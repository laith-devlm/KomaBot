import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

import { DATA_DIR } from "../config.ts";
import { engineHomes } from "../engine-homes/engine-homes.ts";
import { removeTempDir } from "../testing/cleanup.ts";
import { preparePiAgentHome, readPiDefaultModel } from "./pi-agent-dir.ts";
import { ownedPiSessionFile, preparePiSessionDir } from "./pi-session.ts";

it("uses a per-instance Pi home with provider settings and auth from a configured alias", async () => {
  const directory = mkdtempSync(join(tmpdir(), "komabot-pi-person-"));
  try {
    const source = join(directory, "alias");
    mkdirSync(source);
    const models = '{"providers":{"fixture":{}}}';
    writeFileSync(join(source, "models.json"), models);
    writeFileSync(join(source, "settings.json"), JSON.stringify({ defaultProvider: "fixture", defaultModel: "chosen", packages: ["person-package"] }));
    writeFileSync(join(source, "auth.json"), '{"fixture":"synthetic"}');
    writeFileSync(join(source, "SYSTEM.md"), "personal instructions");
    writeFileSync(join(source, "mcp.json"), "{}");
    const env = { HOME: directory, PI_CODING_AGENT_DIR: "~/alias" };
    const ownEnv = preparePiAgentHome(env, "alias-instance").env;
    const own = ownEnv.PI_CODING_AGENT_DIR!;
    expect(own).not.toBe(source);
    expect(preparePiAgentHome(env, "other-instance").env.PI_CODING_AGENT_DIR).not.toBe(own);
    expect(readPiDefaultModel(ownEnv)).toBe("fixture/chosen");
    expect(JSON.parse(readFileSync(join(own, "settings.json"), "utf8"))).toEqual({ defaultProvider: "fixture", defaultModel: "chosen" });
    expect(readFileSync(join(own, "auth.json"), "utf8")).toBe('{"fixture":"synthetic"}');
    expect(existsSync(join(own, "SYSTEM.md"))).toBe(false);
    expect(existsSync(join(own, "mcp.json"))).toBe(false);
    writeFileSync(join(own, "models.json"), '{"providers":{"injected":{}}}');
    expect(readFileSync(join(source, "models.json"), "utf8")).toBe(models);
    preparePiAgentHome(env, "alias-instance");
    expect(readFileSync(join(own, "models.json"), "utf8")).toContain("injected");
    unlinkSync(join(source, "auth.json"));
    preparePiAgentHome(env, "alias-instance");
    expect(existsSync(join(own, "auth.json"))).toBe(false);
  } finally {
    await removeTempDir(directory);
  }
});

it("keeps Pi sessions and agent homes inside their instance, bot, conversation and audience boundaries", () => {
  const turn = { botId: "bot-one", threadId: "thread" };
  const own = preparePiSessionDir(turn, "instance");
  const ready = join(own, "owned.jsonl");
  writeFileSync(ready, "{}\n");
  const foreign = preparePiSessionDir({ ...turn, botId: "bot-two" }, "instance");
  const foreignFile = join(foreign, "foreign.jsonl");
  writeFileSync(foreignFile, "{}\n");
  const linked = join(own, "linked.jsonl");
  linkSync(foreignFile, linked);
  expect(ownedPiSessionFile(ready, own, true)).toBe(ready);
  expect(ownedPiSessionFile(linked, own, true)).toBeNull();
  expect(ownedPiSessionFile(foreignFile, own, true)).toBeNull();
  expect(ownedPiSessionFile(join(own, "missing.jsonl"), own, true)).toBeNull();
  expect(preparePiSessionDir(turn, "other-instance")).not.toBe(own);
  expect(preparePiSessionDir({ ...turn, threadId: "alternate" }, "instance")).not.toBe(own);
  engineHomes.start({ dataDir: DATA_DIR, audienceOf: id => id === "team" ? "team" : "member:owner", threads: () => [] });
  try {
    expect(() => preparePiSessionDir(turn, "instance")).toThrow(/audience/);
    const team = engineHomes.within("team", () => [preparePiSessionDir(turn, "instance"), preparePiAgentHome({}, "instance").env.PI_CODING_AGENT_DIR]);
    const person = engineHomes.within("person", () => [preparePiSessionDir(turn, "instance"), preparePiAgentHome({}, "instance").env.PI_CODING_AGENT_DIR]);
    expect(team[0]).not.toBe(person[0]);
    expect(team[1]).not.toBe(person[1]);
    expect(ownedPiSessionFile(ready, team[0]!, true)).toBeNull();
  } finally {
    engineHomes.stop();
  }
});
