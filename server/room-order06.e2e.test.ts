// Order 06: one isolated scripted room. Explicit recipients share the admission
// window, a stopped participant does not cancel the sibling, and an unaddressed
// line still reaches the configured member.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlKomaBot } from "../scripts/control-komabot.ts";
import { handleToolCall, request } from "../scripts/mcp-server.ts";
import { openSse } from "./testing/sse.ts";
import { readHandoffs } from "./testing/handoff-rows.ts";

it("serves an explicit pair from the frozen window, stops one, and leaves policy to the lead", async () => {
  const session = await launchVerificationServer({ ...process.env, FAKE_CLAUDE_STREAM_CADENCE: "3:90" }, undefined, undefined, undefined, undefined, { scripted: true });
  const env = { KOMABOT_URL: session.info.url };
  const cli = (...args: string[]) => runControlKomaBot(args, { env }) as Promise<any>;
  const api = (path: string, body?: unknown, method = "POST") => request(
    path,
    body === undefined ? {} : { method, headers: { Origin: session.info.url }, body: JSON.stringify(body) },
    session.info.url,
  ) as Promise<any>;
  const tool = (name: string, args: Record<string, unknown>) => handleToolCall(name, args, (path, options) => request(path, options, session.info.url)) as Promise<any>;
  const events = await openSse(`${session.info.url}/api/events`, { Origin: session.info.url });
  const planPath = join(session.info.dataDir, "room-plan.json");
  const evidence = () => existsSync(`${planPath}.evidence.jsonl`)
    ? readFileSync(`${planPath}.evidence.jsonl`, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
    : [];
  try {
    const lead = (await cli("new-bot", "--name", "Lead", "--section", "A")).bot;
    const pika = (await cli("new-bot", "--name", "Pika", "--section", "A")).bot;
    const nova = (await cli("new-bot", "--name", "Nova", "--section", "A")).bot;
    const june = (await cli("new-bot", "--name", "June", "--section", "A")).bot;
    const room = (await tool("create_channel", { name: "Launch", member_ids: [lead.id, pika.id, nova.id, june.id] })).channel;
    const send = (text: string) => api(`/api/groups/${room.id}/messages`, { text, threadId: room.activeTaskId });
    await api(`/api/groups/${room.id}`, { defaultResponder: { kind: "member", botId: lead.id } }, "PATCH");
    const gate = join(session.info.dataDir, "pika.gate");
    const ready = join(session.info.dataDir, "pika.ready");
    const firstGate = join(session.info.dataDir, "first.gate");
    const firstPika = join(session.info.dataDir, "first-pika.ready");
    const firstNova = join(session.info.dataDir, "first-nova.ready");
    const secondNova = join(session.info.dataDir, "second-nova.ready");
    const novaGate = join(session.info.dataDir, "nova.gate");
    const juneReady = join(session.info.dataDir, "june.ready");
    writeFileSync(planPath, JSON.stringify({
      [lead.id]: { reply: "LEAD-HELLO" },
      [pika.id]: { turns: [{ reply: "Pika answered the first request.", readyFile: firstPika, gateFile: firstGate }, { reply: "PIKA-SHOULD-STOP", readyFile: ready, gateFile: gate }] },
      [nova.id]: { turns: [{ reply: "Nova answered the first request.", readyFile: firstNova, gateFile: firstGate }, { reply: "NOVA-AFTER-STOP", readyFile: secondNova, gateFile: novaGate }] },
      [june.id]: { reply: "JUNE-AFTER-CAPACITY", readyFile: juneReady },
    }));
    const asked = "@Pika @Nova check the gate";
    await send(asked);
    await expect.poll(() => ({
      ready: [existsSync(firstPika), existsSync(firstNova)],
      participants: readHandoffs(session.info.dataDir).filter(node => node.parentId).map(node => [node.status, node.result]),
    }), { timeout: 30_000 }).toEqual({ ready: [true, true], participants: [["running", ""], ["running", ""]] });
    writeFileSync(firstGate, "release");
    const partial = (id: string, answer: string) => events.until(frame => frame.kind === "runtime" && frame.event?.type === "reply.projected" &&
      frame.event.threadId === room.activeTaskId && frame.event.speaker.botId === id && typeof frame.event.text === "string" &&
      frame.event.text.length > 0 && frame.event.text !== answer && answer.startsWith(frame.event.text), 30_000);
    const [pikaLive, novaLive] = await Promise.all([partial(pika.id, "Pika answered the first request."), partial(nova.id, "Nova answered the first request.")]);
    expect(pikaLive.event.executionThreadId).not.toBe(novaLive.event.executionThreadId);
    expect(pikaLive.event.operationId).toBe(novaLive.event.operationId);
    for (const answer of ["Pika answered the first request.", "Nova answered the first request."]) {
      const final = await events.until(frame => frame.kind === "message" && frame.threadId === room.activeTaskId && frame.message?.text === answer);
      expect(Math.max(events.frames.indexOf(pikaLive), events.frames.indexOf(novaLive))).toBeLessThan(events.frames.indexOf(final));
    }
    await events.until(event => event.kind === "group" && event.group?.id === room.id &&
      event.group.working === false && events.frames.indexOf(event) > events.frames.indexOf(novaLive));
    await expect.poll(() => evidence().filter((turn) => turn.botId === nova.id).length, { timeout: 40_000 }).toBe(1);
    const turns = evidence();
    expect(turns.filter((turn) => turn.botId === lead.id)).toHaveLength(0);
    expect(turns.filter((turn) => turn.botId === pika.id)).toHaveLength(1);
    const novaTurn = turns.find((turn) => turn.botId === nova.id);
    expect(JSON.stringify(novaTurn.prompt ?? novaTurn)).not.toContain("Pika answered the first request.");
    const messages = (await api(`/api/threads/${room.activeTaskId}/messages`)).messages as Array<{ role: string; text?: string }>;
    expect(messages.find((message) => message.role === "user")?.text).toBe(asked);

    const earlierStops = new Set(events.frames.flatMap((event) => (event.group?.activeStops ?? []).map((stop: { generation: string }) => stop.generation)));
    expect(await send("@Pika @Nova @June once more")).toMatchObject({ ok: true, message: { text: "@Pika @Nova @June once more" } });
    await expect.poll(() => ({
      ready: [existsSync(ready), existsSync(secondNova)],
      participants: readHandoffs(session.info.dataDir).filter(node => node.parentId && node.text.includes("once more")).map(node => [node.status, node.result]),
    }), { timeout: 30_000 }).toEqual({ ready: [true, true], participants: [["running", ""], ["running", ""], ["queued", ""]] });
    expect(existsSync(juneReady)).toBe(false);
    const frame = await events.until((event) => event.kind === "group" && event.group?.id === room.id
      && (event.group.activeStops ?? []).some((stop: { botId: string; generation: string }) => stop.botId === pika.id && !earlierStops.has(stop.generation)), 30_000);
    const stop = frame.group.activeStops.find((candidate: { botId: string }) => candidate.botId === pika.id);
    const stopped = await api(`/api/groups/${room.id}/interrupt`, {
      threadId: stop.threadId, operationId: stop.operationId, botId: stop.botId, generation: stop.generation,
    });
    expect(stopped.ok).toBe(true);
    await expect.poll(() => existsSync(juneReady), { timeout: 30_000 }).toBe(true);
    writeFileSync(novaGate, "release");
    await expect.poll(() => evidence().filter((turn) => turn.botId === nova.id).length, { timeout: 40_000 }).toBe(2);
    expect(evidence().filter((turn) => turn.botId === lead.id)).toHaveLength(0);
    expect(evidence().filter((turn) => turn.botId === pika.id)).toHaveLength(1);
    await cli("wait", "--channel", room.id, "--timeout", "30");
    const settled = (await api(`/api/threads/${room.activeTaskId}/messages`)).messages as Array<{ text?: string }>;
    for (const answer of ["Pika answered the first request.", "Nova answered the first request.", "NOVA-AFTER-STOP", "JUNE-AFTER-CAPACITY"]) {
      expect(settled.filter(row => row.text === answer)).toHaveLength(1);
    }
    expect(settled.some(row => row.text === "PIKA-SHOULD-STOP")).toBe(false);

    await send("Summarize what @Pika wrote.");
    await expect.poll(() => evidence().filter((turn) => turn.botId === lead.id).length, { timeout: 40_000 }).toBe(1);
    expect(evidence().filter((turn) => turn.botId === pika.id)).toHaveLength(1);
    expect(evidence().filter((turn) => turn.botId === nova.id)).toHaveLength(2);
  } finally {
    events.close();
    await session.close();
  }
}, 120_000);
