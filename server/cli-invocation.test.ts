import { describe, expect, it } from "vitest";

import { cliCommand, cliPrefix } from "./cli-invocation.ts";

describe("cliPrefix", () => {
  it("prints commands the way the CLI was started", () => {
    expect(cliPrefix({}, "/home/me/.npm/_npx/1a2b/node_modules/komabot/dist-server/komabot.js")).toBe("npx komabot");
    expect(cliPrefix({ npm_command: "exec" }, "/repo/node_modules/vitest/vitest.mjs"), "another tool run by npx").toBe("komabot");
    expect(cliPrefix({ npm_lifecycle_event: "komabot" }, "/repo/server/komabot.ts")).toBe("pnpm komabot");
    expect(cliPrefix({ npm_lifecycle_event: "kmb" }, "/repo/server/komabot.ts")).toBe("pnpm kmb");
    expect(cliPrefix({ KOMABOT_CLI_PREFIX: "docker compose exec komabot komabot" }, "/app/dist-server/komabot.js")).toBe("docker compose exec komabot komabot");
    expect(cliPrefix({ KOMABOT_CLI_PREFIX: "docker compose exec kmb komabot" }, "/app/dist-server/komabot.js")).toBe("docker compose exec kmb komabot");
    expect(cliPrefix({}, "/usr/lib/node_modules/komabot/dist-server/komabot.js")).toBe("komabot");
    expect(cliCommand("pair", {}, "C:\\Users\\me\\AppData\\Local\\npm-cache\\_npx\\9\\node_modules\\komabot\\x.js")).toBe("npx komabot pair");
  });
});
