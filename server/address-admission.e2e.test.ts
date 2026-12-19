import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlKomaBot } from "../scripts/control-komabot.ts";
import { request } from "../scripts/mcp-server.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";
import { openSse } from "./testing/sse.ts";

/** A fixture turn's launch instructions plus its own message, where changed parts arrive when the process was kept warm. */
const told = (turn: any): string => {
  const content = turn.prompt?.message?.content;
  return `${turn.system}\n${typeof content === "string" ? content : JSON.stringify(content ?? "")}`;
};

interface Bot {
  id: string;
  name: string;
  threadId: string;
}
type BotLike = Pick<Bot, "id" | "threadId"> & Partial<Pick<Bot, "name">>;

interface StoredRow {
  id: string;
  role: string;
  text: string | null;
  body: any;
}

interface Fixture {
  url: string;
  api: (path: string, body?: unknown, method?: string) => Promise<any>;
  koma: Bot;
  pika: Bot;
  nashmi: Bot;
  plan: Record<string, any>;
  save: () => void;
  evidence: () => any[];
  file: (name: string) => string;
  count: (id: string) => number;
  tally: () => string;
  messages: (threadId: string) => Promise<any[]>;
  stored: (threadId: string) => StoredRow[];
  send: (text: string, recipients: string[], sendId?: string) => Promise<any>;
  wait: (bot: BotLike) => Promise<any>;
  nodes: () => any[];
}

async function fixture(test: (f: Fixture) => Promise<void>, fakeEnv: NodeJS.ProcessEnv = {}) {
  const plain = fakeEnv.KOMABOT_PLAIN_LOOPBACK === "1";
  const desktopOwner = plain ? undefined : fakeEnv.KOMABOT_TEST_DESKTOP_OWNER_TOKEN ?? randomBytes(32).toString("base64url");
  const parent: NodeJS.ProcessEnv = { ...process.env, ...fakeEnv };
  delete parent.KOMABOT_PLAIN_LOOPBACK;
  if (desktopOwner) parent.KOMABOT_TEST_DESKTOP_OWNER_TOKEN = desktopOwner;
  else {
    delete parent.KOMABOT_TEST_DESKTOP_OWNER_TOKEN;
    delete parent.KOMABOT_DESKTOP_PARENT;
  }
  const realFetch = globalThis.fetch;
  if (desktopOwner) globalThis.fetch = (input, init = {}) => realFetch(input, { ...init,
    headers: { ...Object.fromEntries(new Headers(init.headers)), "x-komabot-desktop-owner": desktopOwner } });
  try {
  const session = await launchVerificationServer(parent, undefined, undefined, undefined, undefined, { scripted: true });
  const cli = (...args: string[]) => runControlKomaBot(args, { env: { KOMABOT_URL: session.info.url } }) as Promise<any>;
  const api = (path: string, body?: unknown, method = "POST") => request(path, body === undefined ? {} : { method, body: JSON.stringify(body) }, session.info.url) as Promise<any>;
  try {
    const make = async (name: string): Promise<Bot> => {
      const created = (await cli("new-bot", "--name", name, "--section", "Desk")).bot;
      const row = (await api("/api/bots")).bots.find((bot: any) => bot.id === created.id);
      return { id: created.id, name, threadId: row.threadId };
    };
    const koma = await make("Koma");
    const pika = await make("Pika");
    const nashmi = await make("Nashmi");
    const planPath = join(session.info.dataDir, "room-plan.json");
    const plan: Record<string, any> = {};
    const save = () => writeFileSync(planPath, JSON.stringify(plan));
    const evidence = () => existsSync(`${planPath}.evidence.jsonl`)
      ? readFileSync(`${planPath}.evidence.jsonl`, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
      : [];
    const count = (id: string) => evidence().filter((turn) => turn.botId === id).length;
    const tally = () => [koma, pika, nashmi].map((bot) => count(bot.id)).join(",");
    const messages = async (threadId: string) => (await api(`/api/threads/${threadId}/messages`)).messages;
    const stored = (threadId: string): StoredRow[] => {
      const db = new DatabaseSync(join(session.info.dataDir, "messages.db"), { readOnly: true });
      try {
        const rows = db.prepare("SELECT id, role, text, json FROM messages WHERE thread_id = ?").all(threadId) as Array<{ id: string; role: string; text: string | null; json: string }>;
        return rows.map((row) => ({ id: row.id, role: row.role, text: row.text, body: JSON.parse(row.json) }));
      } finally { db.close(); }
    };
    const send = (text: string, recipients: string[], sendId?: string) => api(`/api/bots/${koma.id}/messages`, {
      threadId: koma.threadId, text, mentions: recipients, sendId: sendId ?? randomUUID(), addressing: { version: 1, recipients },
    });
    const wait = (bot: BotLike) => cli("wait", "--bot", bot.id, "--task", bot.threadId, "--timeout", "30");
    await test({ url: session.info.url, api, koma, pika, nashmi, plan, save, evidence, file: (name) => join(session.info.dataDir, name), count, tally, messages, stored, send, wait, nodes: () => readHandoffs(session.info.dataDir) });
  } finally { await session.close(); }
  } finally { globalThis.fetch = realFetch; }
}

const ARABIC = "ما التعليمات التي وصلتك يا @Pika";

it("admits an Arabic suffix once, keeps one body, and continues on its bound task", () => fixture(async (f) => {
  const reply = "وصلتني التعليمات كما كتبتها.";
  const follow = "ما زالت تلك التعليمات هي السياق.";
  f.plan[f.koma.id] = { reply: "ANCHOR SHOULD NOT SPEAK" };
  f.plan[f.pika.id] = { turns: [{ reply }, { reply: follow }, { reply: "السياق ما زال كما وصل." }] };
  f.save();
  const sendId = randomUUID();
  const stream = await openSse(`${f.url}/api/events`);
  try {
    const delivery = stream.until((frame) => frame.kind === "message" && frame.threadId === f.koma.threadId && frame.message?.text === reply, 30_000);
    const sent = await f.send(ARABIC, [f.pika.id], sendId);
    const home = sent.addressed[0].threadId as string;
    expect(home).toEqual(expect.any(String));
    expect(home).not.toBe(f.pika.threadId);
    expect(sent.addressed).toEqual([{ botId: f.pika.id, ok: true, threadId: home }]);
    expect(sent.message.text).toBe(ARABIC);
    const again = await f.send(ARABIC, [f.pika.id], sendId);
    expect(again.message.id).toBe(sent.message.id);
    const frame = await delivery;
    expect(frame.message.from.botId).toBe(f.pika.id);
    expect(frame.message.requestMessageId).toBe(sent.message.id);
    expect((await f.wait(f.pika)).status).toBe("settled");
    await expect.poll(f.tally, { timeout: 15_000 }).toBe("0,1,0");
    const task = (await f.api("/api/bots")).bots.find((bot: any) => bot.id === f.pika.id).tasks.find((item: any) => item.threadId === home);
    expect(task.title).toBe("New thread");
    expect(task.titleFromFirstMessage).toBeFalsy();
    const sourceRows = f.stored(f.koma.threadId);
    expect(sourceRows.filter((row) => row.role === "user" && row.text === ARABIC)).toHaveLength(1);
    const route = sourceRows.find((row) => row.text === ARABIC)?.body.addressRoute;
    expect(route).toMatchObject({ proof: "desktop", principal: "desktop" });
    expect(route.recipients).toEqual([expect.objectContaining({ botId: f.pika.id, threadId: home, phase: expect.any(String) })]);
    const shown = sourceRows.find((row) => row.body.directReply && row.body.from?.botId === f.pika.id);
    expect(shown?.text).toBeNull();
    expect(shown?.body.requestMessageId).toBe(sent.message.id);
    const homeRows = f.stored(home);
    const pointer = homeRows.find((row) => row.body.canonicalUser);
    expect(pointer).toMatchObject({ text: null, role: "user" });
    expect(pointer?.body.canonicalUser).toMatchObject({ threadId: f.koma.threadId, messageId: sent.message.id, homeThreadId: home });
    expect(pointer?.body.text).toBeUndefined();
    expect(homeRows.filter((row) => row.role === "bot" && row.text === reply)).toHaveLength(1);
    expect((await f.messages(f.koma.threadId)).filter((row: any) => row.text === reply)).toHaveLength(1);
    const opened = told(f.evidence().filter((turn) => turn.botId === f.pika.id).at(-1));
    expect(opened).toContain(ARABIC);
    const continued = "وماذا بعد؟";
    const revised = "وماذا بعد ذلك؟";
    await f.api(`/api/bots/${f.pika.id}/messages`, { threadId: home, text: continued });
    expect((await f.wait(f.pika)).status).toBe("settled");
    await expect.poll(f.tally, { timeout: 20_000 }).toBe("0,2,0");
    expect(told(f.evidence().filter((turn) => turn.botId === f.pika.id).at(-1))).toContain(continued);
    const followRow = f.stored(home).find((row) => row.role === "user" && row.text === continued);
    expect(followRow?.id).toEqual(expect.any(String));
    await f.api(`/api/bots/${f.pika.id}/messages/${followRow!.id}/edit`, {
      threadId: home, text: revised, sendId: randomUUID(),
    });
    await expect.poll(f.tally, { timeout: 20_000 }).toBe("0,3,0");
    expect((await f.wait(f.pika)).status).toBe("settled");
    const replayed = told(f.evidence().filter((turn) => turn.botId === f.pika.id).at(-1));
    expect(replayed).toContain("rewound this conversation");
    expect(replayed).toContain(ARABIC);
    expect(replayed).toContain(revised);
    await f.api(`/api/bots/${f.pika.id}`, { hidden: true }, "PATCH");
    const hidden = await f.messages(f.koma.threadId);
    expect(hidden.find((row: any) => row.id === shown?.id)?.textCode).toBe("chat.exchangeUnavailable");
    expect(f.stored(home).some((row) => row.text === reply)).toBe(true);
  } finally { stream.close(); }
}), 90_000);

it("reuses one bound task per source across sends and keeps it after settlement", () => fixture(async (f) => {
  f.plan[f.koma.id] = { reply: "ANCHOR SHOULD NOT SPEAK" };
  f.plan[f.pika.id] = { turns: [{ reply: "أول رد" }, { reply: "ثانٍ" }, { reply: "تابعت من هنا" }, { reply: "بعد ذلك" }, { reply: "ثالث" }, { reply: "من المحادثة الأخرى" }] };
  f.plan[f.nashmi.id] = { reply: "رد ناشمي" };
  f.save();
  const send = (text: string, recipients: string[], sendId: string) => f.api(`/api/bots/${f.koma.id}/messages`, {
    threadId: f.koma.threadId, text, mentions: recipients, sendId, addressing: { version: 1, recipients },
  });
  const homeWait = (threadId: string) => f.wait({ id: f.pika.id, threadId });
  const first = await send("@Pika, أول مهمة", [f.pika.id], randomUUID());
  const home = first.addressed[0].threadId as string;
  expect(home).not.toBe(f.pika.threadId);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,1,0");
  expect((await homeWait(home)).status).toBe("settled");

  const second = await send("@Pika, ثانٍ", [f.pika.id], randomUUID());
  expect(second.addressed).toEqual([{ botId: f.pika.id, ok: true, threadId: home }]);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,2,0");
  expect((await homeWait(home)).status).toBe("settled");

  // The person follows up in the bound task itself: an ordinary turn whose authorized context is retained, not dropped.
  const followUp = await f.api(`/api/bots/${f.pika.id}/messages`, { threadId: home, text: "أكمل من هنا" });
  expect((await homeWait(home)).status).toBe("settled");
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,3,0");
  const pikaTurns = f.evidence().filter((turn: any) => turn.botId === f.pika.id);
  expect(pikaTurns.map((turn: any) => turn.threadId)).toEqual([home, home, home]);
  expect(told(pikaTurns[2])).toContain("أكمل من هنا");
  expect(told(pikaTurns[2]), "the retained context needs no forced rebuild").not.toContain("rewound this conversation");
  const followEdit = "وماذا بعد ذلك؟";
  await f.api(`/api/bots/${f.pika.id}/messages/${followUp.message.id}/edit`, { threadId: home, text: followEdit, sendId: randomUUID() });
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,4,0");
  expect((await homeWait(home)).status).toBe("settled");
  const rebuilt = told(f.evidence().filter((turn: any) => turn.botId === f.pika.id).at(-1));
  expect(rebuilt).toContain("rewound this conversation");
  expect(rebuilt).toContain(followEdit);
  expect(rebuilt).toContain("أول مهمة");

  // A third addressed send still reuses the same task after the person's own turn there.
  const third = await send("@Pika, ثالث", [f.pika.id], randomUUID());
  expect(third.addressed).toEqual([{ botId: f.pika.id, ok: true, threadId: home }]);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,5,0");
  expect((await homeWait(home)).status).toBe("settled");

  // The bound task is a normal task of the recipient: listed, not the selected chat, and it never closed.
  const pika = (await f.api("/api/bots")).bots.find((bot: any) => bot.id === f.pika.id);
  const bound = pika.tasks.find((item: any) => item.threadId === home);
  expect(bound).toMatchObject({ title: expect.any(String) });
  expect(bound.closedBy).toBeUndefined();
  expect(bound.archivedAt).toBeUndefined();
  expect(pika.tasks.find((item: any) => item.threadId === f.pika.threadId)).toBeDefined();

  // A distinct source conversation binds its own task and never touches the first one.
  const other = await f.api(`/api/bots/${f.nashmi.id}/messages`, {
    threadId: f.nashmi.threadId, text: "@Pika, من محادثة أخرى", mentions: [f.pika.id], sendId: randomUUID(),
    addressing: { version: 1, recipients: [f.pika.id] },
  });
  const otherHome = other.addressed[0].threadId as string;
  expect(other.addressed?.[0]).toMatchObject({ botId: f.pika.id, ok: true });
  expect(otherHome).toEqual(expect.any(String));
  expect(otherHome).not.toBe(home);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,6,0");
  expect((await homeWait(otherHome)).status).toBe("settled");
  expect(f.stored(home).map((row) => row.text).filter((text) => text === "من محادثة أخرى")).toEqual([]);
  expect((await f.messages(home)).some((row: any) => row.text === "من محادثة أخرى")).toBe(false);

  // Retrying the exact send still replays the same operation on the same bound task.
  const replay = await send("@Pika, ثالث", [f.pika.id], third.message.sendId);
  expect(replay.message.id).toBe(third.message.id);
  expect(f.tally()).toBe("0,6,0");
}), 150_000);

it("admits a leading address to the selected bot and not the anchor", () => fixture(async (f) => {
  const reply = "The release is on Thursday.";
  const text = "@Pika, when is the release?";
  f.plan[f.koma.id] = { reply: "ANCHOR SHOULD NOT SPEAK" };
  f.plan[f.pika.id] = { reply };
  f.save();
  const sent = await f.send(text, [f.pika.id]);
  const home = sent.addressed[0].threadId as string;
  expect(sent.addressed).toEqual([{ botId: f.pika.id, ok: true, threadId: home }]);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,1,0");
  expect((await f.wait({ id: f.pika.id, threadId: home })).status).toBe("settled");
  expect((await f.messages(f.koma.threadId)).filter((row: any) => row.text === reply && row.from?.botId === f.pika.id)).toHaveLength(1);
  expect(f.stored(f.koma.threadId).filter((row) => row.text === text)).toHaveLength(1);
  expect(f.stored(home).find((row) => row.body.canonicalUser)?.text).toBeNull();
}), 60_000);

it("invokes each selected bot once and includes the anchor only when it is selected", () => fixture(async (f) => {
  f.plan[f.pika.id] = { turns: [
    { reply: "Pika: the export changed" },
    { reply: "Pika: Thursday" },
    { reply: "Pika: only me" },
  ] };
  f.plan[f.nashmi.id] = { turns: [{ reply: "Nashmi: the export changed" }] };
  f.plan[f.koma.id] = { turns: [{ reply: "Koma: Thursday" }] };
  f.save();
  const both = "@Pika @Nashmi, what changed?";
  const sent = await f.send(both, [f.pika.id, f.nashmi.id]);
  expect(sent.addressed?.map((one: any) => one.botId)).toEqual([f.pika.id, f.nashmi.id]);
  expect(sent.addressed?.every((one: any) => one.ok && one.threadId && one.threadId !== f.pika.threadId && one.threadId !== f.nashmi.threadId)).toBe(true);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,1,1");
  expect((await f.messages(f.koma.threadId)).filter((row: any) => row.text === "Pika: the export changed" || row.text === "Nashmi: the export changed")).toHaveLength(2);
  expect(f.stored(f.koma.threadId).filter((row) => row.text === both)).toHaveLength(1);

  const included = "@Pika @Koma, when is it?";
  const withAnchor = await f.send(included, [f.pika.id, f.koma.id]);
  expect(withAnchor.addressed?.map((one: any) => one.botId)).toEqual([f.pika.id, f.koma.id]);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("1,2,1");
  const source = await f.messages(f.koma.threadId);
  expect(source.filter((row: any) => row.text === "Koma: Thursday" && !row.from)).toHaveLength(1);
  expect(source.filter((row: any) => row.text === "Pika: Thursday" && row.from?.botId === f.pika.id)).toHaveLength(1);
  expect(f.stored(f.koma.threadId).filter((row) => row.role === "user" && row.text === included)).toHaveLength(1);
  expect(f.stored(f.koma.threadId).find((row) => row.text === "Koma: Thursday")?.body.directReply).toBeUndefined();

  const only = "@Pika @Koma, status?";
  const picked = await f.send(only, [f.pika.id]);
  const pikaHome = picked.addressed[0].threadId as string;
  expect(pikaHome).toEqual(expect.any(String));
  expect(pikaHome).not.toBe(f.pika.threadId);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("1,3,1");
  expect((await f.messages(f.koma.threadId)).filter((row: any) => row.text === "Koma: Thursday")).toHaveLength(1);
  expect((await f.messages(f.koma.threadId)).some((row: any) => row.text === "Pika: only me")).toBe(true);
  expect((await f.messages(pikaHome)).some((row: any) => row.text === "Pika: only me")).toBe(true);
}), 120_000);

it("shows both genuine work results and lets the requester synthesize and the person continue", () => fixture(async (f) => {
  const text = "@Koma, coordinate with @Pika and @Nashmi on the export.";
  const first = "Pika verified the export.";
  const second = "Nashmi verified its headers.";
  const synthesis = "Both export checks passed.";
  const brief = "Check the export independently";
  f.plan[f.koma.id] = { steps: [{ arguments: { bot_ids: [f.pika.id, f.nashmi.id], message: brief } }],
    reply: "Coordinating the checks", resumeReply: synthesis };
  f.plan[f.pika.id] = { turns: [{ reply: first }, { reply: "The export is ready." }] };
  f.plan[f.nashmi.id] = { reply: second };
  f.save();
  const sent = await f.send(text, [f.koma.id, f.pika.id, f.nashmi.id]);
  expect(sent.addressed).toBeUndefined();
  await expect.poll(() => f.count(f.koma.id), { timeout: 30_000 }).toBeGreaterThan(0);
  expect((await f.wait(f.koma)).status).toBe("settled");
  const bots = (await f.api("/api/bots")).bots;
  const sourceRows = f.stored(f.koma.threadId);
  const history = await f.messages(f.koma.threadId);
  expect(history.filter((row) => row.text === synthesis)).toHaveLength(1);
  for (const [peer, result] of [[f.pika, first], [f.nashmi, second]] as const) {
    const node = f.nodes().find((job) => job.botId === peer.id && job.status === "completed" && job.mode === "work");
    expect(node).toBeDefined();
    const recipient = bots.find((bot: Bot) => bot.id === peer.id);
    const task = recipient.tasks.find((row: { threadId: string }) => row.threadId === node.threadId);
    expect(task).toMatchObject({ collaboration: true });
    expect(task.closedBy).toBeUndefined();
    expect(task.archivedAt).toBeUndefined();
    const answer = f.stored(node.threadId).find((row) => row.text === result);
    expect(answer).toBeDefined();
    const reference = sourceRows.find((row) => row.body.directReply?.messageId === answer?.id);
    expect(reference, JSON.stringify({ job: node.id, terminal: answer?.body.turnTerminal, succeeded: answer?.body.turnSucceeded, coordinatedAnswer: answer?.body.coordinatedAnswer, outcome: node.result, statusOnly: node.statusOnly })).toMatchObject({ text: null, body: { from: { botId: peer.id }, requestMessageId: sent.message.id } });
    expect(history.filter((row) => row.text === result)).toEqual([expect.objectContaining({ id: reference!.id, from: expect.objectContaining({ botId: peer.id }) })]);
    expect((await f.messages(node.threadId)).some((row) => row.from?.botId === f.koma.id && row.text?.includes(brief))).toBe(true);
  }
  const pikaHome = f.nodes().find((node) => node.botId === f.pika.id && node.mode === "work")!.threadId;
  await f.api('/api/bots/' + f.pika.id + '/messages', { threadId: pikaHome, text: "Is the export ready?" });
  expect((await f.wait({ id: f.pika.id, threadId: pikaHome })).status).toBe("settled");
  expect((await f.messages(pikaHome)).filter((row) => row.text === "The export is ready.")).toHaveLength(1);
  await f.api('/api/bots/' + f.pika.id, { hidden: true }, "PATCH");
  const revokedHistory = await f.messages(f.koma.threadId);
  const redacted = revokedHistory.find((row) => row.id === sourceRows.find((raw) => raw.body.from?.botId === f.pika.id && raw.body.directReply)?.id);
  expect(redacted).toMatchObject({ textCode: "chat.exchangeUnavailable" });
  expect(redacted.from).toBeUndefined();
  expect(redacted.attachments).toBeUndefined();
  expect(JSON.stringify(revokedHistory)).not.toContain(pikaHome);
  const exported = await f.api("/api/threads/" + f.koma.threadId + "/export?format=json");
  expect(JSON.stringify(exported)).not.toContain(pikaHome);
  expect(JSON.stringify(exported)).not.toContain(first);
  await f.api("/api/bots/" + f.pika.id, { hidden: false }, "PATCH");
  await f.api("/api/bots/" + f.koma.id, { hidden: true }, "PATCH");
  expect((await f.messages(pikaHome)).some((row) => row.text?.includes(brief))).toBe(false);
}), 90_000);

it("does not dispatch contextual text, code, quotes, handles, or a hidden bot", () => fixture(async (f) => {
  f.plan[f.koma.id] = { turns: [
    { reply: "Yesterday Pika found the note." },
    { reply: "That is a code sample." },
    { reply: "That is inline." },
    { reply: "That is a quote." },
    { reply: "That is a handle." },
  ] };
  f.plan[f.pika.id] = { reply: "PIKA SHOULD NOT SPEAK" };
  f.save();
  await expect(f.api(`/api/bots/${f.koma.id}/messages`, {
    threadId: f.koma.threadId, text: ARABIC, addressing: { version: 2, recipients: [f.pika.id] },
  })).rejects.toThrow(/addressing must be version 1/);
  await expect(f.api(`/api/bots/${f.koma.id}/messages/guarded`, {
    threadId: f.koma.threadId, sendId: "guarded-address-01", text: ARABIC, expectedActiveLeafId: "leaf",
    addressing: { version: 1, recipients: [f.pika.id] },
  })).rejects.toThrow(/guarded sends require/);
  const contextual = [
    "Say what @Pika found yesterday",
    "See ```\n@Pika\n``` please",
    "Run `@Pika` now",
    'He said "يا @Pika" yesterday',
    "Mail user@Pika about the build",
  ];
  for (const [index, text] of contextual.entries()) {
    const sent = await f.send(text, [f.pika.id]);
    expect(sent.addressed, text).toBeUndefined();
    await expect.poll(f.tally, { timeout: 30_000 }).toBe(`${index + 1},0,0`);
    expect((await f.wait(f.koma)).status).toBe("settled");
  }
  expect(f.evidence().map((turn) => turn.botId)).toEqual([f.koma.id, f.koma.id, f.koma.id, f.koma.id, f.koma.id]);
  await f.api(`/api/bots/${f.pika.id}`, { hidden: true }, "PATCH");
  const refused = await f.send(ARABIC, [f.pika.id]);
  expect(refused.addressed).toEqual([{ botId: f.pika.id, ok: false, error: "that bot is unavailable" }]);
  expect((await f.wait(f.koma)).status).toBe("settled");
  expect(f.tally()).toBe("5,0,0");
  expect(f.stored(f.koma.threadId).filter((row) => row.text === ARABIC)).toHaveLength(1);
  expect((await f.messages(f.koma.threadId)).some((row: any) => row.text === "PIKA SHOULD NOT SPEAK")).toBe(false);
}), 120_000);

it("branches an addressed send onto a new copy without a second anchor turn", () => fixture(async (f) => {
  const first = "ما التعليمات التي وصلتك يا @Pika";
  const edited = "ما الجديد يا @Pika";
  f.plan[f.koma.id] = { reply: "ANCHOR SHOULD NOT SPEAK" };
  f.plan[f.pika.id] = { turns: [{ reply: "First answer" }, { reply: "Branched answer" }] };
  f.save();
  const sent = await f.send(first, [f.pika.id]);
  const home = sent.addressed[0].threadId as string;
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,1,0");
  expect((await f.wait({ id: f.pika.id, threadId: home })).status).toBe("settled");
  const editPath = `/api/bots/${f.koma.id}/messages/${sent.message.id}/edit`;
  const edit = { threadId: f.koma.threadId, text: edited, sendId: randomUUID() };
  const branched = await f.api(editPath, edit);
  expect(branched.message.id).not.toBe(sent.message.id);
  expect(branched.message.text).toBe(edited);
  expect(branched.addressed).toEqual([{ botId: f.pika.id, ok: true, threadId: home }]);
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,2,0");
  expect((await f.wait({ id: f.pika.id, threadId: home })).status).toBe("settled");
  expect(await f.api(editPath, edit)).toEqual(branched);
  expect(f.tally()).toBe("0,2,0");
  const texts = f.stored(f.koma.threadId).filter((row) => row.role === "user").map((row) => row.text);
  expect(texts).toEqual(expect.arrayContaining([first, edited]));
  expect(f.stored(home).filter((row) => row.role === "bot" && (row.text === "First answer" || row.text === "Branched answer"))).toHaveLength(2);
  const pointers = f.stored(home).filter((row) => row.body.canonicalUser);
  expect(pointers.map((row) => row.body.canonicalUser.messageId).sort()).toEqual([sent.message.id, branched.message.id].sort());
  expect(pointers.every((row) => row.text === null)).toBe(true);
}), 90_000);

it("replays a committed cross-thread address edit without a sendId", () => fixture(async (f) => {
  const initial = "Initial answer.";
  const answer = "Edited answer.";
  f.plan[f.koma.id] = { reply: "ANCHOR SHOULD NOT SPEAK" };
  f.plan[f.pika.id] = { turns: [{ reply: initial }, { reply: answer }] };
  f.save();
  const source = await f.send("@Pika, what is the first answer?", [f.pika.id]);
  const home = source.addressed[0].threadId as string;
  expect((await f.wait({ id: f.pika.id, threadId: home })).status).toBe("settled");
  expect(f.tally()).toBe("0,1,0");
  const editPath = `/api/bots/${f.koma.id}/messages/${source.message.id}/edit`;
  const edit = { threadId: f.koma.threadId, text: "@Pika, what is the revised answer?" };
  const first = await f.api(editPath, edit);
  expect(first.message.id).not.toBe(source.message.id);
  expect(first.addressed).toEqual([{ botId: f.pika.id, ok: true, threadId: home }]);

  const db = new DatabaseSync(f.file("messages.db"), { readOnly: true });
  try {
    const receipts = db.prepare("SELECT key, result FROM command_receipts WHERE kind = ? AND key = ?");
    const editKey = `address.branch:${source.message.id}:${edit.text}`;
    expect(receipts.get("address.admit", editKey)).toBeDefined();
    const retry = await f.api(editPath, edit);
    expect(retry).toEqual(first);
    expect(receipts.get("address.admit", editKey)).toMatchObject({ result: JSON.stringify(first.message.id) });
    expect((await f.wait({ id: f.pika.id, threadId: home })).status).toBe("settled");
    expect(f.tally()).toBe("0,2,0");

    const sourceRows = f.stored(f.koma.threadId);
    const destinationRows = f.stored(home);
    const edited = sourceRows.filter((row) => row.text === edit.text);
    expect(edited).toHaveLength(1);
    expect(edited[0]?.body.addressRoute.recipients).toHaveLength(1);
    const operation = edited[0]?.body.addressRoute.recipients[0];
    expect(operation).toMatchObject({ phase: "complete", generation: expect.any(String), turnId: expect.any(String) });
    expect(receipts.all("address.admit", `address.start:${operation.operationId}`)).toHaveLength(1);
    expect(destinationRows.filter((row) => row.body.canonicalUser?.messageId === first.message.id))
      .toEqual([expect.objectContaining({ id: operation.userRefId, text: null })]);
    expect(destinationRows.filter((row) => row.text === edit.text)).toEqual([]);
    expect(destinationRows.filter((row) => row.text === answer)).toHaveLength(1);
    expect(sourceRows.filter((row) => row.text === answer)).toEqual([]);
    expect(sourceRows.filter((row) => row.body.requestMessageId === first.message.id && row.body.directReply)).toHaveLength(1);

    await f.api(`/api/bots/${f.pika.id}`, { hidden: true }, "PATCH");
    const revoked = await f.api(editPath, edit);
    expect(revoked.message.id).toBe(first.message.id);
    expect(revoked.addressed).toEqual([]);
    expect(JSON.stringify(revoked)).not.toContain(f.pika.threadId);
    expect(JSON.stringify(revoked)).not.toContain(home);
    expect(f.tally()).toBe("0,2,0");
  } finally { db.close(); }
}), 90_000);

it("claims only the surviving address after the recipient's active turn completes", () => fixture(async (f) => {
  const readyFile = f.file("earlier.ready"), gateFile = f.file("earlier.release");
  f.plan[f.pika.id] = { turns: [{ readyFile, gateFile, reply: "Earlier answer" }, { reply: "Surviving address answer" }] };
  f.save();
  const first = await f.send("@Pika, first question", [f.pika.id]);
  const home = first.addressed[0].threadId as string;
  await expect.poll(() => existsSync(readyFile), { timeout: 30_000 }).toBe(true);
  const cancelled = await f.send("@Pika, cancel this question", [f.pika.id]);
  const surviving = await f.send("@Pika, answer this question", [f.pika.id]);
  const route = (id: string) => f.stored(f.koma.threadId).find((row) => row.id === id)?.body.addressRoute.recipients[0];
  expect(route(first.message.id)).toMatchObject({ phase: "started", threadId: home });
  expect(route(cancelled.message.id)).toMatchObject({ phase: "accepted", threadId: home });
  expect(route(surviving.message.id)).toMatchObject({ phase: "accepted", threadId: home });

  const queueId = route(cancelled.message.id).queueId;
  const working = await f.api("/api/threads/" + f.koma.threadId + "/job?projection=exchanges");
  expect(working.addressed).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: route(first.message.id).operationId, status: "running", threadId: home, botId: f.pika.id }),
    expect.objectContaining({ id: route(cancelled.message.id).operationId, status: "queued", queueId, canStop: true }),
    expect.objectContaining({ id: route(surviving.message.id).operationId, status: "queued" }),
  ]));
  expect(await f.api(`/api/bots/${f.pika.id}/queue/${queueId}`, { threadId: home }, "DELETE")).toMatchObject({ ok: true });
  expect(route(cancelled.message.id)).toMatchObject({ phase: "complete", error: expect.any(String) });
  writeFileSync(gateFile, "release");
  await expect.poll(() => route(surviving.message.id)?.phase, { timeout: 30_000 }).toBe("complete");
  expect(f.tally()).toBe("0,2,0");
  const rows = f.stored(home);
  const survivor = route(surviving.message.id);
  expect(survivor.answerId).toEqual(expect.any(String));
  expect(rows.find((row) => row.id === survivor.answerId)?.body).toMatchObject({ turnSucceeded: true, turnTerminal: true });
  expect(route(cancelled.message.id).answerId).toBeUndefined();
  const settled = await f.api("/api/threads/" + f.koma.threadId + "/job?projection=exchanges");
  expect(settled.addressed).toEqual([]);
  expect(settled.version).not.toBe(working.version);
  const pointers = rows.filter((row) => row.body.canonicalUser);
  expect(pointers).toEqual([
    expect.objectContaining({ body: expect.objectContaining({ canonicalUser: expect.objectContaining({ messageId: first.message.id }) }) }),
    expect.objectContaining({
      id: route(surviving.message.id).userRefId,
      body: expect.objectContaining({ canonicalUser: expect.objectContaining({ messageId: surviving.message.id }) }),
    }),
  ]);
  const answer = rows.find((row) => row.text === "Earlier answer");
  expect(answer).toBeDefined();
  const ancestors = new Set<string>();
  let parent = pointers.at(-1)?.body.parentId;
  while (parent && !ancestors.has(parent)) {
    ancestors.add(parent);
    parent = rows.find((row) => row.id === parent)?.body.parentId;
  }
  expect(ancestors.has(answer!.id)).toBe(true);
}), 90_000);

it("does not dispatch an address from plain loopback", () => fixture(async (f) => {
  f.plan[f.koma.id] = { reply: "The anchor heard it." };
  f.plan[f.pika.id] = { reply: "PIKA SHOULD NOT SPEAK" };
  f.save();
  const sent = await f.send(ARABIC, [f.pika.id]);
  expect(sent.addressed).toBeUndefined();
  await expect.poll(f.tally, { timeout: 30_000 }).toBe("1,0,0");
  expect(f.stored(f.koma.threadId).find((row) => row.text === ARABIC)?.body.addressRoute).toBeUndefined();
  expect(f.stored(f.pika.threadId).some((row) => row.body.canonicalUser)).toBe(false);
}, { KOMABOT_PLAIN_LOOPBACK: "1" }), 60_000);

it("revalidates the paired principal for canonical quotes, files, replay and queued turns", () => fixture(async (f) => {
  const pair = async () => {
    const opened = await f.api("/api/auth/pairing", { scopes: ["client"] });
    const signed = await f.api("/api/auth/pair", { code: opened.code, label: "Address fixture" });
    expect(signed.session.scopes).toContain("client");
    return signed;
  };
  const actor = await pair();
  const other = await pair();
  const as = (session: { token: string }, path: string, init?: RequestInit) => fetch(f.url + path, {
    ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), authorization: `Bearer ${session.token}`, origin: f.url },
  });
  const post = (session: { token: string }, path: string, body: object) => as(session, path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const sendPath = `/api/bots/${f.koma.id}/messages`;
  const sourceHistory = `/api/threads/${f.koma.threadId}/messages`;
  const firstAnswer = "The fixture answer is cobalt.";
  const readyFile = f.file("revocation.ready"), gateFile = f.file("revocation.release");
  f.plan[f.pika.id] = { turns: [{ reply: firstAnswer }, { readyFile, gateFile, reply: "Earlier turn complete" }, { reply: "Eligible turn complete" }] };
  f.plan[f.nashmi.id] = { reply: "I read the earlier answer." };
  f.save();

  const upload = await as(actor, "/api/files?name=fixture.txt", {
    method: "POST", headers: { "content-type": "text/plain" }, body: "fixture text bytes",
  });
  expect(upload.status).toBe(201);
  const { path } = await upload.json() as { path: string };
  const request = {
    text: `@Pika, please read this.

<attached-file path="${path}" name="fixture.txt" />`,
    threadId: f.koma.threadId, sendId: randomUUID(), addressing: { version: 1, recipients: [f.pika.id] },
  };
  const restriction = { visibility: { people: ["different@example.test"] } };
  await f.api(`/api/bots/${f.koma.id}`, restriction, "PATCH");
  expect((await post(actor, sendPath, request)).status).toBe(404);
  await f.api(`/api/bots/${f.koma.id}`, { visibility: "everyone" }, "PATCH");
  await f.api(`/api/bots/${f.pika.id}`, restriction, "PATCH");
  const refused = await post(actor, sendPath, { ...request, sendId: randomUUID() });
  expect(refused.status).toBe(202);
  expect((await refused.json() as { addressed: unknown }).addressed).toEqual([{ botId: f.pika.id, ok: false, error: expect.any(String) }]);
  expect(f.tally()).toBe("0,0,0");
  await f.api(`/api/bots/${f.pika.id}`, { visibility: "everyone" }, "PATCH");
  const stream = await openSse(`${f.url}/api/events`, { authorization: `Bearer ${actor.token}`, origin: f.url });
  try {
    const hello = await stream.until((event) => event.kind === "hello");
    const first = await post(actor, sendPath, request);
    expect(first.status).toBe(202);
    const sent = await first.json() as { message: { id: string }; addressed: Array<{ threadId: string }> };
    const home = sent.addressed[0]!.threadId;
    expect(home).not.toBe(f.pika.threadId);
    expect(sent.addressed).toEqual([{ botId: f.pika.id, ok: true, threadId: home }]);
    const event = await stream.until((one) => one.kind === "message" && one.threadId === f.koma.threadId && one.message?.text === firstAnswer, 30_000);
    const answerId = event.message.id;
    expect(event.message.from.botId).toBe(f.pika.id);
    expect(f.stored(f.koma.threadId).find((row) => row.id === sent.message.id)?.body.addressRoute.sessionId).toBe(actor.session.id);
    const pointer = f.stored(home).find((row) => row.body.canonicalUser?.messageId === sent.message.id)!;
    expect(pointer.text).toBeNull();
    const filePath = `/api/threads/${home}/messages/${pointer.id}/file`;
    const file = await post(actor, filePath, { path });
    expect(file.status).toBe(200);
    expect(await file.text()).toBe("fixture text bytes");
    expect((await post(other, filePath, { path })).status).toBe(404);

    const quote = {
      threadId: f.koma.threadId, text: "@Nashmi, what did Pika say?", replyToId: answerId, sendId: randomUUID(),
      addressing: { version: 1, recipients: [f.nashmi.id] },
    };
    expect((await post(other, sendPath, quote)).status).toBe(404);
    expect((await post(actor, sendPath, quote)).status).toBe(202);
    await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,1,1");
    const quoteTurn = f.evidence().find((turn) => turn.botId === f.nashmi.id);
    const nashmiHome = quoteTurn.threadId as string;
    expect(nashmiHome).not.toBe(f.nashmi.threadId);
    expect(told(quoteTurn)).toContain(firstAnswer);
    expect(f.stored(f.nashmi.threadId).some((row) => row.text?.includes(firstAnswer))).toBe(false);
    expect((await f.wait({ id: f.nashmi.id, threadId: nashmiHome })).status).toBe("settled");
    const nashmiSend = `/api/bots/${f.nashmi.id}/messages`;
    const continued = await post(actor, nashmiSend, { threadId: nashmiHome, text: "Continue the quote." });
    expect(continued.status).toBe(202);
    const continuation = (await continued.json() as { message: { id: string } }).message.id;
    expect((await f.wait({ id: f.nashmi.id, threadId: nashmiHome })).status).toBe("settled");
    const edit = await post(actor, `${nashmiSend}/${continuation}/edit`, { threadId: nashmiHome, text: "Continue the quoted subject." });
    expect(edit.status).toBe(202);
    await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,1,3");
    const rebuilt = told(f.evidence().filter((turn) => turn.botId === f.nashmi.id).at(-1));
    expect(rebuilt).toContain("rewound this conversation");
    expect(rebuilt).toContain(firstAnswer);

    await f.api(`/api/bots/${f.pika.id}/messages`, { threadId: home, text: "Hold the recipient queue" });
    await expect.poll(() => existsSync(readyFile), { timeout: 30_000 }).toBe(true);
    const queued = await post(actor, sendPath, { ...request, text: "@Pika, revoked while queued", sendId: randomUUID() });
    expect(queued.status).toBe(202);
    const { message: pending } = await queued.json() as { message: { id: string } };
    const route = () => f.stored(f.koma.threadId).find((row) => row.id === pending.id)?.body.addressRoute.recipients[0];
    expect(route()).toMatchObject({ phase: "accepted" });
    const survivor = await f.send("@Pika, eligible after revocation", [f.pika.id]);

    expect(await f.api(`/api/auth/sessions/${actor.session.id}`, {}, "DELETE")).toEqual({ ok: true });
    expect((await as(actor, sourceHistory)).status).toBe(401);
    const later = await as(other, sourceHistory);
    expect(later.status).toBe(200);
    expect((await later.json() as { messages: Array<{ id: string }> }).messages.find((row: any) => row.id === answerId)).toMatchObject({ textCode: "chat.exchangeUnavailable" });
    const preview = await as(other, `/api/bots/${f.koma.id}?messages=20`);
    expect(preview.status).toBe(200);
    expect((await preview.json() as { bot: { messages: Array<{ id: string }> } }).bot.messages.find((row: any) => row.id === answerId)).toMatchObject({ textCode: "chat.exchangeUnavailable" });
    expect((await post(other, sendPath, quote)).status).toBe(404);
    expect((await post(other, filePath, { path })).status).toBe(404);
    const retry = await post(other, sendPath, request);
    expect(retry.status).toBe(202);
    expect(await retry.json()).not.toHaveProperty("addressed");
    const streamId = hello.cursor.split(":")[0];
    const beforeAnswer = `${streamId}:${event.seq - 1}`;
    const replay = await openSse(`${f.url}/api/events?since=${beforeAnswer}`, { authorization: `Bearer ${other.token}`, origin: f.url });
    try {
      expect(await replay.until((item) => item.kind === "hello")).toMatchObject({ resumed: true });
      const withheld = await replay.until((item) => item.kind === "message" && item.message?.id === answerId);
      expect(withheld.message).toMatchObject({ textCode: "chat.exchangeUnavailable" });
      expect(withheld.message).not.toHaveProperty("from");
      expect(withheld.message).not.toHaveProperty("attachments");
    } finally { replay.close(); }

    writeFileSync(gateFile, "release");
    await expect.poll(() => route()?.phase, { timeout: 30_000 }).toBe("complete");
    expect(route()).not.toHaveProperty("turnId");
    expect(route()).not.toHaveProperty("userRefId");
    await expect.poll(f.tally, { timeout: 30_000 }).toBe("0,3,3");
    expect(f.stored(home).some((row) => row.body.canonicalUser?.messageId === survivor.message.id)).toBe(true);
  } finally {
    writeFileSync(gateFile, "release");
    stream.close();
  }
}), 120_000);
