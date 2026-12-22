import { describe, expect, it } from "vitest";

import { teamPolicySignature } from "./cloud-team-policy.ts";
import { teamRosterSignature } from "./cloud-team-roster.ts";
import { teamAwaySignature } from "./host/team-away.ts";
import { pagesHomeSignature } from "./pages/access.ts";

const SECRET = "s".repeat(43);

describe.skipIf(process.env.KOMABOT_VERIFY_CLOUD_ADMIN_CONTRACT !== "1")("cloud admin receiver compatibility deferred (skipped unless KOMABOT_VERIFY_CLOUD_ADMIN_CONTRACT=1)", () => {
  describe("T-089", () => {
    it("computes the fingerprint and signature exactly as komabot-cloud's server/cloud-team-policy.ts does", () => {
      // The same vectors are pinned in komabot-cloud tests/cloud-team-policy.test.ts.
      expect(teamPolicySignature("s".repeat(43), "cm-test-home", "1792670400", "nonce-nonce-nonce-1", '{"v":1,"loaded":null,"problem":null}')).toBe("ZNkIYIIuPldLp7gQ4cy7s1zQJpBiWkyP8DOyRtRz03w");
    });
  });

  describe("T-098", () => {
    it("signs as komabot-cloud's server/cloud-team-roster.ts does", () => {
      // The same vector is pinned in komabot-cloud tests/cloud-team-join.test.ts.
      expect(teamRosterSignature(SECRET, "cm-test-home", "1792670400", "nonce-nonce-nonce-1", '{"v":1,"emails":["ada@acme.test"]}')).toBe("WvlpjOna5b6fkOkqkNZgLdv0c913uLp8ufS_2gFEI3Y");
    });
  });

  describe("T-124", () => {
    it("signs the way the Admin checks (a fixed vector both repositories test)", () => {
      expect(teamAwaySignature("secret-of-the-home", "cm-acme", "1762765200", "nonce-0123456789abcdef", '{"v":1,"notices":[]}'))
        .toBe("wXx8Ty3f-Z1Ag0DrNs80GxPT4KwAZ6RoIzrRF139vAI");
    });
  });

  describe("T-164", () => {
    it("signs a home's request exactly as the Admin checks it", () => {
      // The same vector is pinned in komabot-cloud tests/cloud-pages.test.ts.
      expect(pagesHomeSignature("s".repeat(43), "cm-test-home", "1792670400", "nonce-nonce-nonce-1", '{"action":"create"}')).toBe("smys7kDYS99REKsdwsd9OaXv6pH_hP1Wajaq3KrTiVo");
    });
  });
});
