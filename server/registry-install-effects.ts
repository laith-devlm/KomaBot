import { canonicalJson, type PackageDocument } from "../shared/package-format.ts";
import { importedBaselineFields, importedTaskBaseline } from "./imported-baseline.ts";
import { memberFromAgent } from "./package-import.ts";
import { releaseLook, scheduleValue } from "./package-parts.ts";
import { importedMemberProfile } from "./team-manifest.ts";
import type { BotRecord, GroupRecord } from "./store.ts";
import type { Routine } from "./routines.ts";

export interface RegistryInstallEffects {
  document: PackageDocument;
  operationId: string;
  section: string;
  existingBotNames: readonly string[];
  claims: readonly { kind: string; key: string; allocatedId: string }[];
  bots: readonly BotRecord[];
  rooms: readonly GroupRecord[];
  routines: readonly Routine[];
  readSkills(botId: string): readonly { name: string; enabled: boolean; content: string }[];
}

export function verifyRegistryInstallEffects(input: RegistryInstallEffects): void {
  const fail = (part: string): never => { throw new Error(`Registry install verification failed: ${part}`); };
  const equal = (actual: unknown, expected: unknown, part: string) => {
    if (canonicalJson(actual) !== canonicalJson(expected)) fail(part);
  };
  const pkg = input.document.package;
  const expected = [
    ...pkg.agents.map(({ key }) => ({ kind: "bot", key })),
    ...(pkg.rooms ?? []).map(({ key }) => ({ kind: "group", key })),
    ...(pkg.routines ?? []).map(({ key }) => ({ kind: "routine", key })),
  ];
  const claims = input.claims;
  if (claims.length !== expected.length || new Set(claims.map((c) => `${c.kind}\0${c.key}`)).size !== claims.length || new Set(claims.map((c) => c.allocatedId)).size !== claims.length) fail("claims");
  const records = [...input.bots, ...input.rooms, ...input.routines];
  if (records.length !== expected.length || new Set(records.map((r) => r.id)).size !== records.length) fail("records");
  const resolve = <T extends { id: string; importOwner?: { installId: string; kind: string; key: string; journalManaged?: true } }>(kind: string, key: string, values: readonly T[]): T => {
    const claim = claims.find((c) => c.kind === kind && c.key === key);
    const record = claim && values.find((r) => r.id === claim.allocatedId);
    if (!record || record.importOwner?.installId !== input.operationId || record.importOwner.kind !== kind || record.importOwner.key !== key || record.importOwner.journalManaged !== true) return fail(`${kind}:${key} ownership`);
    return record;
  };
  const bots = new Map(pkg.agents.map((agent) => [agent.key, resolve("bot", agent.key, input.bots)]));
  const rooms = new Map((pkg.rooms ?? []).map((room) => [room.key, resolve("group", room.key, input.rooms)]));
  const names = new Set(input.existingBotNames.map((name) => name.trim().toLowerCase()));
  const skills = new Map((pkg.skills?.entries ?? []).map((s) => [s.name, s]));
  for (const agent of pkg.agents) {
    const bot = bots.get(agent.key)!;
    const profile = importedMemberProfile(memberFromAgent(agent), names);
    for (const [key, value] of Object.entries(profile)) equal(bot[key as keyof BotRecord] ?? null, value ?? null, `bot:${agent.key}.${key}`);
    equal(bot.soul ?? "", agent.soul ?? "", `bot:${agent.key}.soul`);
    const look = releaseLook(agent.appearance);
    equal({
      color: bot.color,
      mascotExpression: bot.mascotExpression ?? null,
      mascotBody: bot.mascotBody ?? null,
      avatar: bot.avatarUrl ?? null,
      crop: bot.avatarCrop ?? null,
    }, look, `bot:${agent.key}.look`);
    for (const [key, value] of Object.entries(importedBaselineFields())) equal(bot[key as keyof BotRecord], value, `bot:${agent.key}.${key}`);
    if (bot.cwd || bot.importOrigin?.kind !== "package" || bot.section !== input.section) fail(`bot:${agent.key}.baseline`);
    if (bot.recordBrowserSteps || bot.playbooks?.length) fail(`bot:${agent.key}.unsupported`);
    const task = bot.tasks?.[0];
    if (bot.tasks?.length !== 1 || !task || task.threadId !== bot.threadId) return fail(`bot:${agent.key}.task`);
    equal({ approvalMode: task.approvalMode, autoApprove: task.autoApprove, alwaysAllow: task.alwaysAllow }, importedTaskBaseline(), `bot:${agent.key}.task`);
    const actualSkills = input.readSkills(bot.id);
    const expectedSkills = (agent.skills ?? []).map((name) => ({ name, enabled: false, content: skills.get(name)?.instructions ?? fail(`skill:${name}`) }));
    equal([...actualSkills].sort((a, b) => a.name.localeCompare(b.name)), expectedSkills.sort((a, b) => a.name.localeCompare(b.name)), `bot:${agent.key}.skills`);
  }
  const chiefs = input.bots.filter((bot) => bot.chiefOfStaff);
  if (!pkg.team?.leader || chiefs.length !== 1 || chiefs[0]?.id !== bots.get(pkg.team.leader)?.id) fail("chief");
  for (const room of pkg.rooms ?? []) {
    const actual = rooms.get(room.key)!;
    const responder = room.defaultResponder;
    const wanted = responder.kind === "agent" ? { kind: "member", botId: bots.get(responder.agent)?.id } : responder.kind === "auto" ? { kind: "auto", ...(responder.agent ? { fallbackBotId: bots.get(responder.agent)?.id } : {}) } : { kind: responder.kind };
    equal({ name: actual.name, section: actual.section, bulletin: actual.bulletin ?? "", members: actual.memberIds, responder: actual.defaultResponder }, { name: room.name, section: input.section, bulletin: room.bulletin ?? "", members: room.members.map((key) => bots.get(key)?.id), responder: wanted }, `room:${room.key}`);
  }
  for (const routine of pkg.routines ?? []) {
    const actual = resolve("routine", routine.key, input.routines);
    equal({
      name: actual.name, prompt: actual.prompt, enabled: actual.enabled, nextRunAt: actual.nextRunAt,
      target: actual.target, botId: actual.botId, groupId: actual.groupId ?? null, schedule: scheduleValue(actual),
    }, {
      name: routine.name, prompt: routine.prompt, enabled: false, nextRunAt: null,
      target: routine.room ? "room-goal" : "bot", botId: bots.get(routine.agent)?.id,
      groupId: routine.room ? rooms.get(routine.room)?.id : null, schedule: scheduleValue(routine),
    }, `routine:${routine.key}`);
  }
}
