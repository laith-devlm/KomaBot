import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));
const TEST_AUTH_SECRET = "test-only-better-auth-secret-with-more-than-32-characters";
const TEST_CLOUDFLARE_TOKEN = "test-only-cloudflare-api-token-with-no-real-access";
const wranglerPath = fileURLToPath(new URL("./wrangler.jsonc", import.meta.url));
const wranglerJsonc = readFileSync(wranglerPath, "utf8");
process.env.BETTER_AUTH_SECRET ??= TEST_AUTH_SECRET;
process.env.CLOUDFLARE_API_TOKEN ??= TEST_CLOUDFLARE_TOKEN;

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: wranglerPath },
      miniflare: {
        bindings: {
          BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
          // The deployed wrangler.jsonc is the account-only profile. The suite
          // still covers the managed profile that existing deployments run,
          // so it supplies that profile's configuration here.
          CONTROL_PLANE_PROFILE: "legacy",
          CLOUDFLARE_ACCOUNT_ID: "1e1779caa7d5551a4224eeb04b40b5dd",
          CLOUDFLARE_ZONE_ID: "95f0a8c928651ce2c2b91480687c31dd",
          COMPANION_HOST_SUFFIX: "komabot.com",
          CLOUDFLARE_API_TOKEN: TEST_CLOUDFLARE_TOKEN,
          // The suite starts from the primary account alone; the account
          // tests add accounts themselves.
          CLOUDFLARE_ENDPOINT_ACCOUNTS: "",
          TEST_WRANGLER_JSONC: wranglerJsonc,
          ALLOWED_ORIGINS: "https://app.komabot.test",
          // wrangler.jsonc enables Resend for production. The suite stays
          // disabled unless a test opts in, and afterEach reads this env.
          EMAIL_PROVIDER: "disabled",
          KOMABOT_TUNNEL_LIMIT: "1000",
          KOMABOT_DNS_RECORD_LIMIT: "3500",
          // The suite exercises reclaiming.
          KOMABOT_TUNNEL_RECLAIM: "on",
          KOMABOT_TUNNEL_OFFLINE_RECLAIM_DAYS: "3",
          KOMABOT_TUNNEL_RECLAIM_PREVIEW_DAYS: "",
          KOMABOT_CLEANUP_SWEEP_LIMIT: "20",
          RELAY_NODES: "relay1.komabot.com,relay2.komabot.com",
          RELAY_NODES_AMERICAS: "",
          RELAY_TOKEN_KID: "k1",
          RELAY_ROLLOUT_PERCENT: "100",
          RELAY_ALLOW_INSTALLATIONS: "",
          RELAY_DISABLED: "0",
          RELAY_CAPABLE_MIN_VERSION: "0.1.145",
          // Release switches start off as the code defaults them; the release
          // and cutoff tests turn each one on themselves.
          RELAY_TUNNEL_RELEASE_PERCENT: "0",
          RELAY_TUNNEL_RELEASE_DAYS: "3",
          TUNNEL_LEGACY_PHONE_CUTOFF_PERCENT: "0",
          TUNNEL_MIN_APP_VERSION: "",
          TUNNEL_REASON_MIN_VERSION: "",
          TEST_MIGRATIONS: await readD1Migrations(`${root}migrations`),
        },
        // An empty database for migration tests that need data written by an
        // older schema before the next migration runs.
        d1Databases: ["MIGRATION_DB"],
      },
    })),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
  },
});
