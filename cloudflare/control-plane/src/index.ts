import { z } from "zod";

import { accountSession, createAuth, debitDailyOTPSendBudget, deleteExpiredVerifications, sweepExpiredAuthRows, type OTPDeliveryState } from "./auth";
import { readConfig, type ControlPlaneConfig } from "./config";
import { errorResponse, HTTPError, json, preflight, secureResponse, withBoundedRequestBody } from "./http";
import { limitedOTPResponse } from "./otp-rate-limit";
import type { CloudflareFetch } from "./cloudflare-api";
import {
  cleanupEndpointForInstallation,
  deleteManagedEndpoint,
  getManagedEndpoint,
  provisionManagedEndpoint,
  sweepManagedEndpointCleanup,
} from "./endpoints";
import { registerPushDevice, sendPush, unregisterPushDevice } from "./push";
import { issueRelayToken, relayAdoption } from "./relay";
import { releaseTunnels, tunnelReleaseHealth } from "./tunnel-release";
import { capacityHealth, reportEndpointAccountProblems, scanTunnelCapacity } from "./tunnel-capacity";
import {
  createInstallation,
  installationSelf,
  listInstallations,
  revokeInstallation,
  rotateInstallationCredential,
} from "./installations";

const SIGN_IN_OTP_PATH = "/api/auth/sign-in/email-otp";
const OTP_SEND_PATH = "/api/auth/email-otp/send-verification-otp";
const AUTH_SIGN_OUT_PATH = "/api/auth/sign-out";
const officialOTPSendSchema = z.object({ email: z.email().max(254), type: z.literal("sign-in") });
const ROTATE_ROUTE = /^\/v1\/installations\/([^/]+)\/credentials\/rotate$/;
const INSTALLATION_ROUTE = /^\/v1\/installations\/([^/]+)$/;
/** Managed transport the account-only profile does not serve. */
const MANAGED_TRANSPORT_ROUTE =
  /^\/v1\/installations\/self\/(?:endpoint(?:\/|$)|relay-token$|push(?:\/|$))/;

const BETTER_AUTH_ERROR_CODES = new Map([
  ["INVALID_EMAIL", "invalid_email"],
  ["INVALID_OTP", "invalid_otp"],
  ["OTP_EXPIRED", "otp_expired"],
  ["TOO_MANY_ATTEMPTS", "rate_limited"],
  ["USER_NOT_FOUND", "invalid_otp"],
  ["VALIDATION_ERROR", "invalid_request"],
]);
const betterAuthErrorSchema = z.object({ code: z.string() }).loose();

function authStatusErrorCode(status: number): string {
  if (status === 400 || status === 422) return "invalid_request";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 405) return "method_not_allowed";
  if (status === 409) return "conflict";
  if (status === 413) return "request_too_large";
  if (status === 415) return "unsupported_media_type";
  if (status === 429) return "rate_limited";
  return "request_failed";
}

function officialAuthRoute(method: string, pathname: string): boolean {
  return (method === "POST" && [OTP_SEND_PATH, SIGN_IN_OTP_PATH, AUTH_SIGN_OUT_PATH].includes(pathname));
}

async function canonicalAuthResponse(response: Response): Promise<Response> {
  if (response.status >= 500) return errorResponse(500, "internal_error");
  if (response.status < 400 || response.status > 499) return response;

  // Better Auth error bodies are dependency-owned and may contain prose or
  // change shape between releases (its rate limiter currently returns only a
  // `message`). Publish only KomaBot's stable, lowercase error contract.
  const payload: unknown = await response.json().catch(() => null);
  const parsed = betterAuthErrorSchema.safeParse(payload);
  const dependencyCode = parsed.success ? parsed.data.code : "";
  const code = BETTER_AUTH_ERROR_CODES.get(dependencyCode) ?? authStatusErrorCode(response.status);
  return errorResponse(response.status, code);
}

async function route(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  config: ControlPlaneConfig,
  requestId: string,
  cloudflareFetch: CloudflareFetch,
  apnsFetch: typeof fetch,
  resendFetch?: typeof fetch,
) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return preflight(request, config);
  if (!config.capabilities.managedEndpoint && MANAGED_TRANSPORT_ROUTE.test(url.pathname)) {
    return errorResponse(503, "managed_unavailable");
  }

  if (url.pathname.startsWith("/api/auth/")) {
    if (config.profile === "account-pilot" && !officialAuthRoute(request.method, url.pathname)) {
      return errorResponse(404, "not_found");
    }
    if (config.profile === "account-pilot" && request.method === "POST" && url.pathname === OTP_SEND_PATH) {
      if (config.emailProvider !== "resend" || !resendFetch) {
        return errorResponse(503, "email_delivery_unavailable");
      }
      const body = await request.clone().json().catch(() => null);
      if (!officialOTPSendSchema.safeParse(body).success) return errorResponse(400, "invalid_request");
    }
    const limited = await limitedOTPResponse(request, env, config.profile);
    if (limited) return limited;
    const officialSend = config.profile === "account-pilot" && request.method === "POST" && url.pathname === OTP_SEND_PATH;
    if (officialSend) {
      try {
        if (!(await debitDailyOTPSendBudget(env))) return errorResponse(429, "rate_limited");
      } catch {
        return errorResponse(503, "auth_unavailable");
      }
    }
    const delivery: OTPDeliveryState = { result: null };
    const auth = createAuth(env, ctx, config, requestId, delivery, resendFetch, officialSend);
    const response = await auth.handler(request);
    // Better Auth's inline expired-code cleanup is off, so sign-in sweeps after
    // responding, except on 429 and 5xx; its per-IP sign-in limit bounds the
    // other 4xx sweeps.
    if (
      config.profile === "legacy"
      && request.method === "POST"
      && url.pathname === SIGN_IN_OTP_PATH
      && response.status !== 429
      && response.status < 500
    ) {
      ctx.waitUntil(deleteExpiredVerifications(env).catch(() => {
        console.error(JSON.stringify({
          message: "expired verification sweep failed",
          requestId,
          errorCode: "auth_internal",
        }));
      }));
    }
    const canonical = await canonicalAuthResponse(response);
    if (config.profile === "account-pilot" && request.method === "POST" && url.pathname === OTP_SEND_PATH) {
      if (response.status >= 400) return canonical;
      if (delivery.result?.type === "accepted") return canonical;
      if (delivery.result?.type === "throttled") return errorResponse(429, "email_delivery_throttled");
      if (delivery.result?.type === "definite-refusal") return errorResponse(502, "email_delivery_failed");
      if (delivery.result?.type === "ambiguous") return errorResponse(503, "email_delivery_unknown");
      return errorResponse(503, "email_delivery_unavailable");
    }
    return canonical;
  }

  const auth = createAuth(env, ctx, config, requestId);
  if (request.method === "GET" && url.pathname === "/v1/me") {
    const session = await accountSession(request, auth);
    if (!session) throw new HTTPError(401, "unauthorized");
    return json({
      user: {
        id: session.user.id,
        email: session.user.email,
        name: session.user.name,
        emailVerified: session.user.emailVerified,
      },
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/installations") {
    return listInstallations(request, env, auth);
  }
  if (request.method === "POST" && url.pathname === "/v1/installations") {
    return createInstallation(request, env, auth);
  }
  if (request.method === "GET" && url.pathname === "/v1/installations/self") {
    return installationSelf(request, env);
  }
  if (url.pathname === "/v1/installations/self/endpoint") {
    if (request.method === "GET") return getManagedEndpoint(request, env);
    if (request.method === "POST") {
      return provisionManagedEndpoint(request, env, config, cloudflareFetch, requestId);
    }
    if (request.method === "DELETE") {
      return deleteManagedEndpoint(request, env, config, cloudflareFetch, requestId);
    }
  }

  if (request.method === "POST" && url.pathname === "/v1/installations/self/relay-token") {
    return issueRelayToken(request, env);
  }

  if (request.method === "POST" && url.pathname === "/v1/installations/self/push/register") {
    return registerPushDevice(request, env);
  }
  if (request.method === "POST" && url.pathname === "/v1/installations/self/push/unregister") {
    return unregisterPushDevice(request, env);
  }
  if (request.method === "POST" && url.pathname === "/v1/installations/self/push/send") {
    return sendPush(request, env, apnsFetch, requestId);
  }

  const rotate = url.pathname.match(ROTATE_ROUTE);
  if (request.method === "POST" && rotate) {
    return rotateInstallationCredential(request, rotate[1], env, auth);
  }
  const installation = url.pathname.match(INSTALLATION_ROUTE);
  if (request.method === "DELETE" && installation) {
    const response = await revokeInstallation(request, installation[1], env, auth);
    if (config.capabilities.managedEndpoint) {
      ctx.waitUntil(cleanupEndpointForInstallation(
        env,
        config,
        installation[1],
        cloudflareFetch,
        requestId,
      ).catch(() => {
        console.error(JSON.stringify({
          message: "revoked installation endpoint cleanup scheduling failed",
          requestId,
          errorCode: "endpoint_internal",
        }));
      }));
    }
    return response;
  }
  return errorResponse(404, "not_found");
}

export function createWorker(
  cloudflareFetch: CloudflareFetch = fetch,
  apnsFetch: typeof fetch = fetch,
  resendFetch: typeof fetch = fetch,
) {
  return {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const requestId = crypto.randomUUID();
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/healthz") {
        let healthConfig: ControlPlaneConfig;
        try {
          healthConfig = readConfig(env);
        } catch {
          return secureResponse(errorResponse(503, "misconfigured"), request, null, requestId);
        }
        // `ok` keeps meaning "this Worker is correctly configured"; desktops
        // gate hosted sign-in on it. Provider capacity is reported beside it
        // so a full quota never hides sign-in, recovery, or local pairing.
        if (healthConfig.profile === "account-pilot") {
          return secureResponse(json({
            ok: true,
            service: "komabot-control-plane",
            capabilities: { managedEndpoint: false, push: false, relay: false },
          }), request, null, requestId);
        }
        const capacity = await capacityHealth(env, healthConfig, ctx).catch(() => null);
        const adoption = await relayAdoption(env).catch(() => null);
        const release = await tunnelReleaseHealth(env, healthConfig).catch(() => null);
        return secureResponse(json({
          ok: true,
          service: "komabot-control-plane",
          ...(capacity === null ? {} : { capacity }),
          ...(adoption === null ? {} : { relayAdoption: adoption }),
          ...(release === null ? {} : { tunnelRelease: release }),
        }), request, null, requestId);
      }

      let config: ControlPlaneConfig | null = null;
      try {
        config = readConfig(env);
        const origin = request.headers.get("origin");
        if (origin && !config.allowedOrigins.has(origin)) {
          return secureResponse(errorResponse(403, "origin_not_allowed"), request, config, requestId);
        }
        const boundedRequest = await withBoundedRequestBody(request);
        return secureResponse(
          await route(boundedRequest, env, ctx, config, requestId, cloudflareFetch, apnsFetch, resendFetch),
          request,
          config,
          requestId,
        );
      } catch (error) {
        if (error instanceof HTTPError) {
          return secureResponse(errorResponse(error.status, error.code), request, config, requestId);
        }
        console.error(JSON.stringify({ message: "request failed", requestId }));
        return secureResponse(errorResponse(500, "internal_error"), request, config, requestId);
      }
    },
    scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): void {
      const requestId = crypto.randomUUID();
      ctx.waitUntil((async () => {
        let config: ControlPlaneConfig;
        try {
          config = readConfig(env);
        } catch {
          console.error(JSON.stringify({
            message: "managed endpoint cleanup sweep failed",
            requestId,
            errorCode: "misconfigured",
          }));
          return;
        }
        // The account-only profile has no managed resources: its cron only
        // bounds the auth tables, so one run stays small on Workers Free.
        if (config.profile === "account-pilot") {
          try {
            await sweepExpiredAuthRows(env);
          } catch {
            console.error(JSON.stringify({
              message: "auth housekeeping failed",
              requestId,
              errorCode: "auth_internal",
            }));
          }
          return;
        }
        // The scan only marks idle rows; the sweep below performs every
        // deletion through the ownership-verified path. A failed scan must
        // never block cleanup that is already queued. Both act on each
        // endpoint's own Cloudflare account.
        try {
          await scanTunnelCapacity(env, config, cloudflareFetch, requestId);
        } catch {
          console.error(JSON.stringify({
            message: "managed endpoint tunnel scan failed",
            requestId,
            errorCode: "endpoint_internal",
          }));
        }
        // Marks only, like the scan: tunnels the relay has replaced, and
        // those a version cutoff ends. The sweep below removes them.
        try {
          await releaseTunnels(env, config, requestId);
        } catch {
          console.error(JSON.stringify({
            message: "managed endpoint tunnel release failed",
            requestId,
            errorCode: "endpoint_internal",
          }));
        }
        try {
          await sweepManagedEndpointCleanup(env, config, cloudflareFetch, requestId);
        } catch {
          console.error(JSON.stringify({
            message: "managed endpoint cleanup sweep failed",
            requestId,
            errorCode: "endpoint_internal",
          }));
        }
        try {
          await reportEndpointAccountProblems(env, config, requestId);
        } catch {
          console.error(JSON.stringify({
            message: "managed endpoint account check failed",
            requestId,
            errorCode: "endpoint_internal",
          }));
        }
      })());
    },
  } satisfies ExportedHandler<Env>;
}

export default createWorker();
