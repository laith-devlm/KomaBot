import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { afterEach, beforeAll } from "vitest";

import { readConfig } from "../src/config";
import { forgetCachedCapacity, forgetReclaimPreview } from "../src/tunnel-capacity";
import { forgetTunnelRelease } from "../src/tunnel-release";

declare global {
  interface Env {
    // The suite also covers the managed profile that existing deployments
    // still run; vitest.config.ts supplies these, not wrangler.jsonc.
    CLOUDFLARE_ACCOUNT_ID?: string;
    CLOUDFLARE_API_TOKEN?: string;
    CLOUDFLARE_ZONE_ID?: string;
    COMPANION_HOST_SUFFIX?: string;
    KOMABOT_TUNNEL_LIMIT?: string;
    KOMABOT_DNS_RECORD_LIMIT?: string;
    KOMABOT_TUNNEL_RECLAIM?: string;
    KOMABOT_TUNNEL_OFFLINE_RECLAIM_DAYS?: string;
    KOMABOT_CLEANUP_SWEEP_LIMIT?: string;
    KOMABOT_TUNNEL_RECLAIM_PREVIEW_DAYS?: string;
    RELAY_NODES?: string;
    RELAY_NODES_AMERICAS?: string;
    RELAY_TOKEN_KID?: string;
    RELAY_TOKEN_SIGNING_KEY?: string;
    RELAY_ALLOW_INSTALLATIONS?: string;
    RELAY_CAPABLE_MIN_VERSION?: string;
    RELAY_TUNNEL_RELEASE_PERCENT?: string;
    RELAY_TUNNEL_RELEASE_DAYS?: string;
    TUNNEL_LEGACY_PHONE_CUTOFF_PERCENT?: string;
    TUNNEL_MIN_APP_VERSION?: string;
    TUNNEL_REASON_MIN_VERSION?: string;
  }
  namespace Cloudflare {
    interface Env {
      MIGRATION_DB: D1Database;
      TEST_MIGRATIONS: D1Migration[];
      /** wrangler.jsonc as written, for configuration tests. */
      TEST_WRANGLER_JSONC: string;
      CLOUDFLARE_ACCOUNT_ID: string;
      CLOUDFLARE_API_TOKEN: string;
      CLOUDFLARE_ZONE_ID: string;
      COMPANION_HOST_SUFFIX: string;
      KOMABOT_TUNNEL_LIMIT: string;
      KOMABOT_DNS_RECORD_LIMIT: string;
      KOMABOT_TUNNEL_RECLAIM: string;
      KOMABOT_TUNNEL_OFFLINE_RECLAIM_DAYS: string;
      KOMABOT_CLEANUP_SWEEP_LIMIT: string;
      KOMABOT_TUNNEL_RECLAIM_PREVIEW_DAYS: string;
      RELAY_NODES: string;
      RELAY_NODES_AMERICAS: string;
      RELAY_TOKEN_KID: string;
      RELAY_TOKEN_SIGNING_KEY?: string;
      RELAY_ALLOW_INSTALLATIONS: string;
      RELAY_CAPABLE_MIN_VERSION: string;
      RELAY_TUNNEL_RELEASE_PERCENT: string;
      RELAY_TUNNEL_RELEASE_DAYS: string;
      TUNNEL_LEGACY_PHONE_CUTOFF_PERCENT: string;
      TUNNEL_MIN_APP_VERSION: string;
      TUNNEL_REASON_MIN_VERSION: string;
    }
  }
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

afterEach(async () => {
  await forgetCachedCapacity(readConfig(env));
  forgetTunnelRelease();
  forgetReclaimPreview();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM otp_recipient_rate_limits"),
    env.DB.prepare("DELETE FROM otp_daily_send_budget"),
    env.DB.prepare("DELETE FROM control_action_rate_limits"),
    env.DB.prepare("DELETE FROM installation_action_rate_limits"),
    env.DB.prepare("DELETE FROM installation_endpoints"),
    env.DB.prepare("DELETE FROM installation_push_devices"),
    // A missing row reads as an empty snapshot (never scanned, never refused).
    env.DB.prepare("DELETE FROM managed_endpoint_account_capacity"),
    env.DB.prepare("DELETE FROM managed_endpoint_reclaim_preview"),
    env.DB.prepare("DELETE FROM installation_credentials"),
    env.DB.prepare("DELETE FROM installations"),
    env.DB.prepare('DELETE FROM "session"'),
    env.DB.prepare('DELETE FROM "account"'),
    env.DB.prepare('DELETE FROM "verification"'),
    env.DB.prepare('DELETE FROM "rateLimit"'),
    env.DB.prepare('DELETE FROM "user"'),
  ]);
});
