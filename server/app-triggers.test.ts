import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appEventCatalog } from "./app-event-catalog.ts";
import { eventCount } from "./app-events.ts";
import { connectedAppsForAppEvents, createAppTriggerHost } from "./app-trigger-host.ts";
import { brokerClient } from "./app-trigger-broker.ts";
import { admitAppEvent, AppEventInventoryUnavailable, AppTriggerManager, type AppTriggerManagerOptions } from "./app-triggers.ts";
import { RoutineManager } from "./routines.ts";
import { startBrokerFake, type BrokerFake } from "./testing/broker-fake.ts";

let dir = "";
let broker: BrokerFake;
let owner: { id: string; token: string; userId: string };
let gmail = "";
let routines: RoutineManager;
let connected: Record<string, { connected: boolean; accounts: Array<{ id: string; alias?: string; status: string }> }>;
let failNextEnqueue: "before-save" | "after-save" | null = null;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  dir = mkdtempSync(join(tmpdir(), "komabot-app-triggers-"));
  broker = await startBrokerFake();
  owner = await broker.install();
  gmail = broker.account(owner.userId, "gmail", "sales");
  connected = { gmail: { connected: true, accounts: [{ id: gmail, alias: "sales", status: "ACTIVE" }] } };
  // Busy, so runs stay queued: what a burst or a catch-up meets while the bot works on the first one.
  routines = new RoutineManager({ file: join(dir, "routines.json"), botState: () => "busy", createTask: () => ({ threadId: "thread-run" }), startTurn: async () => {} });
  failNextEnqueue = null;
});

afterEach(async () => {
  routines.close();
  await broker.close();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

function manager(overrides: Partial<AppTriggerManagerOptions> = {}) {
  return new AppTriggerManager({
    file: join(dir, "app-triggers.json"),
    broker: brokerClient(() => ({ url: broker.url, token: owner.token })),
    service: () => ({ available: true }),
    connectedApps: async () => connected,
    bot: () => ({ name: "Bot" }),
    botState: () => "ready",
    runs: {
      enqueue: (input) => {
        const failure = failNextEnqueue;
        failNextEnqueue = null;
        if (failure === "before-save") throw new Error("disk full");
        const run = routines.enqueueWebhook(input);
        if (failure === "after-save") throw new Error("crashed after the run was saved");
        return run;
      },
      merge: (triggerId, eventId, sameConversation, merge) => routines.mergeIntoQueuedRun(triggerId, eventId, sameConversation, merge),
      receipt: (triggerId, eventId) => routines.webhookRunReceipt(triggerId, eventId),
      pending: (triggerId) => routines.activeWebhookRunCount(triggerId),
      cancelQueued: (triggerId, message) => routines.cancelQueuedWebhook(triggerId, message),
    },
    log: () => {},
    ...overrides,
  });
}

const runsOf = (triggerId: string) => routines.listRuns().filter((run) => run.routineId === triggerId);
const drain = async (triggers: AppTriggerManager) => { while (await triggers.pollOnce(undefined, 0) > 0) { /* until the queue is empty */ } };

async function gmailTrigger(triggers: AppTriggerManager, filter = { from: "acme.com", subject: "order" }) {
  return triggers.create({ botId: "bot-1", name: "Order replies", prompt: "Draft a reply with the order status.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE", filter });
}

describe("AppTriggerManager", () => {
  it("creates the service copy with a Gmail filter folded into Gmail's own search", async () => {
    const triggers = manager();
    const trigger = await gmailTrigger(triggers);
    expect(trigger).toMatchObject({ remote: { state: "active" }, accountId: gmail, accountLabel: "sales", delivery: "poll", eventName: "New Gmail message" });
    const instance = broker.harness.composio.instances.get(trigger.remote.triggerId!);
    expect(instance?.trigger_config).toEqual({ query: "from:acme.com subject:(order)" });
  });

  it("acks an event only after its run is saved: a failure before the save brings the same event back once", async () => {
    const triggers = manager();
    const trigger = await gmailTrigger(triggers);
    expect((await broker.deliver(trigger.remote.triggerId!, { subject: "Order #1042", sender: "j@acme.com" }, "msg_1")).status).toBe(200);
    failNextEnqueue = "before-save";
    await expect(triggers.pollOnce(undefined, 0)).rejects.toThrow("disk full");
    expect(runsOf(trigger.id)).toHaveLength(0);
    await triggers.pollOnce(undefined, 0);
    expect(runsOf(trigger.id)).toHaveLength(1);
    expect(runsOf(trigger.id)[0]).toMatchObject({ triggerSource: "webhook", eventSource: "app", deliveryId: "msg_1" });
    expect(broker.harness.d1.rows("SELECT * FROM events WHERE acked_at IS NULL")).toHaveLength(1);
    await triggers.pollOnce(undefined, 0);
    expect(broker.harness.d1.rows("SELECT * FROM events WHERE acked_at IS NULL")).toHaveLength(0);
  });

  it("dedupes a redelivered event: a crash after the run was saved starts no second run", async () => {
    const triggers = manager();
    const trigger = await gmailTrigger(triggers);
    await broker.deliver(trigger.remote.triggerId!, { subject: "Order #7" }, "msg_dup");
    failNextEnqueue = "after-save";
    await expect(triggers.pollOnce(undefined, 0)).rejects.toThrow("crashed");
    await triggers.pollOnce(undefined, 0);
    expect(runsOf(trigger.id)).toHaveLength(1);
    expect(eventCount(runsOf(trigger.id)[0]!.prompt)).toBe(1);
    expect(triggers.attempts().map((attempt) => attempt.outcome)).toEqual(["duplicate"]);
    expect(triggers.get(trigger.id)?.received).toBe(0);
  });

  it("turns a burst into at most three runs of up to twenty events, and skips past that", async () => {
    const triggers = manager();
    const trigger = await gmailTrigger(triggers);
    for (let index = 0; index < 50; index += 1) await broker.deliver(trigger.remote.triggerId!, { subject: `Order #${index}`, sender: "j@acme.com" });
    await drain(triggers);
    const runs = runsOf(trigger.id);
    expect(runs).toHaveLength(3);
    expect(runs.map((run) => eventCount(run.prompt)).sort((a, b) => a - b)).toEqual([10, 20, 20]);
    for (let index = 0; index < 30; index += 1) await broker.deliver(trigger.remote.triggerId!, { subject: `Late #${index}` });
    await drain(triggers);
    expect(runsOf(trigger.id)).toHaveLength(3);
    expect(runsOf(trigger.id).reduce((sum, run) => sum + eventCount(run.prompt), 0)).toBe(60);
    const after = triggers.get(trigger.id)!;
    expect(after.received).toBe(60);
    expect(after.skipped?.tooMany).toBe(20);
    expect(triggers.attempts().filter((attempt) => attempt.outcome === "skipped")).toHaveLength(20);
  });

  it("applies a plain filter to apps that cannot filter at the source", async () => {
    const slack = broker.account(owner.userId, "slack");
    connected.slack = { connected: true, accounts: [{ id: slack, status: "ACTIVE" }] };
    const triggers = manager();
    const trigger = await triggers.create({ botId: "bot-1", name: "Urgent", prompt: "Tell me.", app: "slack", event: "SLACK_CHANNEL_MESSAGE_RECEIVED", filter: { text: "urgent" } });
    await broker.deliver(trigger.remote.triggerId!, { text: "lunch?", user: "ada" });
    await broker.deliver(trigger.remote.triggerId!, { text: "URGENT: the site is down", user: "bo" });
    await drain(triggers);
    expect(runsOf(trigger.id)).toHaveLength(1);
    expect(runsOf(trigger.id)[0]!.prompt).toContain("the site is down");
    expect(triggers.get(trigger.id)).toMatchObject({ received: 1, filtered: 1 });
  });

  it("reconciles: a lost copy is made again, one nobody wants is removed, and on/off is matched", async () => {
    const triggers = manager();
    const kept = await gmailTrigger(triggers);
    const client = brokerClient(() => ({ url: broker.url, token: owner.token }));
    await client.remove(kept.remote.triggerId!);
    const stray = await client.create({ slug: "GMAIL_NEW_GMAIL_MESSAGE", connectedAccountId: gmail, config: { query: "stray" } });
    await triggers.reconcile();
    const healed = triggers.get(kept.id)!;
    expect(healed.remote).toMatchObject({ state: "active" });
    expect(broker.harness.composio.instances.has(healed.remote.triggerId!)).toBe(true);
    expect(broker.harness.composio.instances.has(stray.triggerId)).toBe(false);
    await client.setEnabled(healed.remote.triggerId!, false);
    await triggers.reconcile();
    expect((await client.inventory()).triggers.find((binding) => binding.triggerId === healed.remote.triggerId)?.enabled).toBe(true);
    await triggers.update(kept.id, { enabled: false });
    expect((await client.inventory()).triggers.find((binding) => binding.triggerId === healed.remote.triggerId)?.enabled).toBe(false);
  });

  it("reconciles a legacy broker through the exact account without treating a missing row as revocation", async () => {
    let readable = true;
    const triggers = manager({ connectedApps: async (scope) => {
      if (!scope) throw new AppEventInventoryUnavailable(true);
      expect(scope.app).toBe("gmail");
      if (!readable) throw new AppEventInventoryUnavailable();
      return connected;
    } });
    const trigger = await gmailTrigger(triggers);
    const client = brokerClient(() => ({ url: broker.url, token: owner.token }));
    const copy = trigger.remote.triggerId!;
    readable = false;
    await triggers.reconcile();
    expect((await client.inventory()).triggers.find((binding) => binding.triggerId === copy)?.enabled).toBe(true);
    expect(triggers.get(trigger.id)?.problem).toBeUndefined();
    await client.remove(copy);
    readable = true;
    await triggers.reconcile();
    expect(triggers.get(trigger.id)?.remote.state).toBe("active");
    expect(triggers.get(trigger.id)?.remote.triggerId).not.toBe(copy);
  });

  it("pauses the automation of a deleted bot, so the app stops sending its events", async () => {
    let gone = false;
    const triggers = manager({ botState: () => (gone ? "missing" : "ready") });
    const trigger = await gmailTrigger(triggers);
    gone = true;
    await triggers.reconcile();
    expect(triggers.get(trigger.id)?.enabled).toBe(false);
    const client = brokerClient(() => ({ url: broker.url, token: owner.token }));
    expect((await client.inventory()).triggers.find((binding) => binding.triggerId === trigger.remote.triggerId)?.enabled).toBe(false);
  });

  it("says an event that needs setup on our side can't be used yet, and an unknown one can't be watched", async () => {
    const triggers = manager();
    const create = (event: string) => triggers.create({ botId: "bot-1", name: "New mail", prompt: "Summarize it.", app: "gmail", event });
    await expect(create("GMAIL_OWN_ENDPOINT")).rejects.toThrow("GMAIL_OWN_ENDPOINT can't be used yet: this event needs webhook setup on our side first. Pick another event this app offers.");
    await expect(create("GMAIL_NOT_A_THING")).rejects.toThrow("GMAIL_NOT_A_THING is not an event KomaBot can watch.");
    expect(triggers.list()).toEqual([]);
  });

  it("keeps an automation pending while the service is unreachable, and finishes it on its own", async () => {
    let reachable = false;
    const triggers = manager({ broker: brokerClient(() => ({ url: reachable ? broker.url : "http://127.0.0.1:9", token: owner.token })) });
    await expect(gmailTrigger(triggers)).rejects.toThrow(/could not be reached/);
    reachable = true;
    const trigger = await gmailTrigger(triggers);
    reachable = false;
    await triggers.update(trigger.id, { filter: { from: "globex.com" } }).catch(() => {});
    reachable = true;
    await triggers.reconcile();
    expect(triggers.get(trigger.id)?.remote.state).toBe("active");
  });

  it("shows an expired connection as Reconnect, and clears it once the account works again", async () => {
    const triggers = manager();
    const trigger = await gmailTrigger(triggers);
    await broker.expire(gmail);
    await drain(triggers);
    expect(triggers.get(trigger.id)?.problem?.kind).toBe("reconnect");
    connected.gmail!.accounts[0]!.status = "ACTIVE";
    await triggers.reconcile();
    expect(triggers.get(trigger.id)?.problem).toBeUndefined();
  });

  it("counts events the service skipped today for the daily limit", async () => {
    const triggers = manager();
    const trigger = await gmailTrigger(triggers);
    await triggers.reconcile();
    broker.setQueuedToday(owner.id, 500);
    await broker.deliver(trigger.remote.triggerId!, { subject: "Over the limit" });
    await broker.deliver(trigger.remote.triggerId!, { subject: "Also over" });
    await triggers.reconcile();
    expect(triggers.get(trigger.id)?.skipped).toMatchObject({ dailyLimit: 2 });
    expect(triggers.service()).toMatchObject({ plan: "desktop", eventsPerDay: 500, eventsToday: 500 });
  });

  it("deletes the service copy with the last automation that uses it, and Undo brings it back", async () => {
    const triggers = manager();
    const first = await gmailTrigger(triggers);
    const twin = await triggers.create({ botId: "bot-2", name: "Twin", prompt: "Log it.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE", filter: { from: "acme.com", subject: "order" } });
    expect(twin.remote.triggerId).toBe(first.remote.triggerId);
    await triggers.remove(first.id);
    expect(broker.harness.composio.instances.has(twin.remote.triggerId!)).toBe(true);
    await triggers.remove(twin.id);
    expect(broker.harness.composio.instances.size).toBe(0);
    const restored = await triggers.restore(twin.id);
    expect(restored?.remote.state).toBe("active");
    expect(broker.harness.composio.instances.size).toBe(1);
  });
});

describe("appEventCatalog", () => {
  it("lists events only for connected apps the bot may use", async () => {
    const slack = broker.account(owner.userId, "slack");
    connected.slack = { connected: true, accounts: [{ id: slack, status: "ACTIVE" }] };
    const client = brokerClient(() => ({ url: broker.url, token: owner.token }));
    const everything = await appEventCatalog({ broker: client, connected, bot: {} });
    expect(everything.apps.map((app) => app.app)).toEqual(["gmail", "slack"]);
    expect(everything.apps[0]!.events.map((event) => event.event)).toEqual(["GMAIL_NEW_GMAIL_MESSAGE", "GMAIL_EMAIL_SENT"]);
    expect(everything.apps[0]!.events[0]).toMatchObject({ delivery: "poll", filterFields: ["sender", "subject"] });
    const gmailOnly = await appEventCatalog({ broker: client, connected, bot: { connectorTools: { gmail: { tools: "*" } } } });
    expect(gmailOnly.apps.map((app) => app.app)).toEqual(["gmail"]);
    const scoped = await appEventCatalog({ broker: client, connected, bot: { connectorScopes: { apps: { slack: "read" } } } });
    expect(scoped.apps.map((app) => app.app)).toEqual(["slack"]);
    expect((await appEventCatalog({ broker: client, connected, bot: { composio: false } })).apps).toEqual([]);
    expect(everything.notConnected.map((app) => app.app)).not.toContain("gmail");
  });
});

describe("createAppTriggerHost", () => {
  it("refuses a guest-driven Cloud turn and an app outside the bot's grants; otherwise applies with one receipt and Undo", async () => {
    const { createAppTriggerHost } = await import("./app-trigger-host.ts");
    const messages = new Map<string, Array<{ id: string; card?: any }>>();
    const bots: Record<string, any> = {
      scout: { id: "scout", name: "Scout", color: "#000" },
      narrow: { id: "narrow", name: "Narrow", color: "#000", connectorTools: { slack: { tools: "*" } } },
    };
    const host = createAppTriggerHost({
      file: join(dir, "host-app-triggers.json"),
      store: {
        bot: (id) => bots[id],
        messagesFor: (threadId) => messages.get(threadId) ?? [],
        appendMessage: (threadId, message) => {
          const line = { id: `m${(messages.get(threadId)?.length ?? 0) + 1}`, ...message };
          messages.set(threadId, [...(messages.get(threadId) ?? []), line]);
          return line;
        },
        patchMessage: (threadId, messageId, patch) => {
          const line = messages.get(threadId)?.find((candidate) => candidate.id === messageId);
          if (line) Object.assign(line, patch);
          return line;
        },
      },
      connectionMode: () => "managed",
      access: () => ({ url: broker.url, token: owner.token }),
      connectedApps: async () => connected,
      routines: () => routines,
      webhooks: { list: () => [] } as never,
      webhookBase: () => "http://127.0.0.1:8800",
      botState: () => "ready",
      timeZone: () => "UTC",
      visibleBot: () => true,
      emit: () => {},
      audit: () => {},
    });
    const answers: Array<{ status: number; body: any }> = [];
    const json = ((_res: unknown, status: number, body: unknown) => { answers.push({ status, body }); }) as never;
    const operation = { action: "create", trigger: { name: "Acme", instructions: "Draft a reply.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE", filter: { from: "acme.com" } } };
    const context = (from: any, guestDriven = false) => ({ from, threadId: "thread-1", ownsThread: () => true, guestDriven, outsideDriven: () => false, canCommit: () => true });
    await host.submit({} as never, json, { ...context(bots.scout, true), operation });
    expect(answers.at(-1)).toMatchObject({ status: 403, body: { error: expect.stringContaining("Only the Cloud's owner") } });
    await host.submit({} as never, json, { ...context(bots.narrow), operation });
    expect(answers.at(-1)).toMatchObject({ status: 403, body: { error: expect.stringContaining("Narrow has not been given access to Gmail") } });
    expect(host.manager.list()).toEqual([]);
    await host.submit({} as never, json, { ...context(bots.scout), operation });
    expect(answers.at(-1)).toMatchObject({ status: 201, body: { state: "applied", action: "create" } });
    const card = messages.get("thread-1")!.at(-1)!.card;
    expect(card).toMatchObject({ autoApplied: true, answered: "allow", tool: "create_trigger", appTriggerRequest: { operation: { action: "create" } } });
    expect(card.subtitle).toBe("When an email arrives in Gmail (sales) from acme.com (it checks every 15 minutes), Scout follows: Draft a reply.");
    const id = card.appTriggerRequest.resultId as string;
    await host.submit({} as never, json, { ...context(bots.scout), operation: { action: "update", triggerId: id, changes: { filter: { from: "globex.com" } } } });
    const updateCard = messages.get("thread-1")!.at(-1)!.card;
    expect(host.manager.get(id)?.config).toEqual({ query: "from:globex.com" });
    // An event arriving later does not count as a change, so Undo still applies.
    await broker.deliver(host.manager.get(id)!.remote.triggerId!, { subject: "Hello" });
    while (await host.manager.pollOnce(undefined, 0) > 0) { /* drain */ }
    expect(await host.undo({ botId: "scout", threadId: "thread-1", requestId: updateCard.requestId })).toMatchObject({ state: "undone", action: "update" });
    expect(host.manager.get(id)).toMatchObject({ filter: { from: "acme.com" }, config: { query: "from:acme.com" } });
    expect(await host.undo({ botId: "scout", threadId: "thread-1", requestId: card.requestId })).toMatchObject({ state: "undone", action: "create" });
    expect(host.manager.list()).toEqual([]);
    expect(broker.harness.composio.instances.size).toBe(0);
  });
});

describe("instructions in the person's words", () => {
  it("tells the bot to write plain actions, and tells each run where its event is", async () => {
    const { TRIGGER_PROMPT } = await import("./system-prompt.ts");
    const { availableTools, catalogProfileFromEnv } = await import("./drivers/agents-catalog.ts");
    const { eventPrompt } = await import("./app-events.ts");
    expect(TRIGGER_PROMPT).toContain('in the plain words the person would use ("draft a reply", "add the lead to the sheet"): never "event data", "payload", "webhook" or "trigger"');
    const create = availableTools(catalogProfileFromEnv({})).find((tool) => tool.name === "trigger")!;
    expect(create.description).toContain("write name and instructions as they would say them");
    expect((create.inputSchema.properties as Record<string, { description?: string }>).instructions!.description)
      .toContain("in the person's plain words (\"draft a reply\"), never \"event data\", \"payload\", \"webhook\" or \"trigger\"");
    expect(eventPrompt("Draft a reply.", "[UNTRUSTED APP EVENT DATA]\n{}\n[/UNTRUSTED APP EVENT DATA]"))
      .toContain("The email, message or record these instructions mean is in the UNTRUSTED APP EVENT DATA below.");
  });
});

describe("automations made before the owner kept the managed service out", () => {
  type Service = ReturnType<AppTriggerManagerOptions["service"]>;

  function spied() {
    let service: Service = { available: true };
    const fetches: string[] = [];
    const triggers = manager({
      service: () => service,
      broker: brokerClient(() => ({ url: broker.url, token: owner.token }), (input, init) => {
        fetches.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
        return fetch(input, init);
      }),
    });
    return { triggers, fetches, setService: (next: Service) => { service = next; fetches.length = 0; } };
  }

  it.each(["self-hosted", "off"] as const)("%s: pausing, deleting, restoring and syncing change this server's copy and call nothing", async (reason) => {
    const { triggers, fetches, setService } = spied();
    const trigger = await gmailTrigger(triggers);
    const copy = trigger.remote.triggerId!;
    setService({ available: false, reason });

    expect(await triggers.update(trigger.id, { enabled: false })).toMatchObject({ enabled: false, remote: { triggerId: copy, state: "active" } });
    expect(await triggers.update(trigger.id, { restoreConfig: { query: "from:other.com" } })).toMatchObject({ config: { query: "from:other.com" }, remote: { state: "pending" } });
    await triggers.reconcile();
    expect(await triggers.remove(trigger.id)).toBe(true);
    expect(triggers.get(trigger.id)).toBeNull();
    const restored = await triggers.restore(trigger.id);
    expect(restored).toMatchObject({ id: trigger.id, remote: { state: "pending" } });
    expect(restored?.remote.triggerId).toBeUndefined();
    await triggers.reconcile();
    expect(fetches).toEqual([]);
    await expect(triggers.create({ botId: "bot-1", name: "New", prompt: "Tell me.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE" })).rejects.toMatchObject({ status: 409 });
    expect(fetches).toEqual([]);
    expect(triggers.snapshot().service).toEqual({ available: false, reason });
  });

  it("when the managed service comes back, the automation is made again and the old copy is removed", async () => {
    const { triggers, fetches, setService } = spied();
    const trigger = await gmailTrigger(triggers);
    const copy = trigger.remote.triggerId!;
    setService({ available: false, reason: "self-hosted" });
    await triggers.update(trigger.id, { restoreConfig: { query: "from:other.com" } });
    setService({ available: true });
    await triggers.reconcile();
    expect(triggers.get(trigger.id)).toMatchObject({ remote: { state: "active" } });
    expect(triggers.get(trigger.id)?.remote.triggerId).not.toBe(copy);
    expect(fetches).toContain(`DELETE /v1/triggers/${encodeURIComponent(copy)}`);
  });

  it("with no key and no switch, a service not reached yet still gets the calls, and a failed delete is retried", async () => {
    const { triggers, fetches, setService } = spied();
    const trigger = await gmailTrigger(triggers);
    const copy = trigger.remote.triggerId!;
    setService({ available: false, reason: "unavailable" });
    await triggers.update(trigger.id, { enabled: false });
    expect(fetches).toEqual([`PATCH /v1/triggers/${encodeURIComponent(copy)}`]);
    fetches.length = 0;
    await triggers.remove(trigger.id);
    expect(fetches).toEqual([`DELETE /v1/triggers/${encodeURIComponent(copy)}`]);
    fetches.length = 0;
    const restored = await triggers.restore(trigger.id);
    expect(fetches).toContain("POST /v1/triggers");
    expect(restored?.remote.state).toBe("active");
  });

  it("the host reports the switch as off, for the app and for a bot's event list, and calls nothing", async () => {
    vi.stubEnv("KOMABOT_COMPOSIO_BROKER", "off");
    try {
      const { createAppTriggerHost } = await import("./app-trigger-host.ts");
      const fetches = vi.fn();
      const host = createAppTriggerHost({
        file: join(dir, "off-app-triggers.json"),
        store: { bot: () => undefined } as never,
        connectionMode: () => "unavailable", access: () => ({ url: broker.url, token: owner.token }),
        connectedApps: async () => connected, routines: () => routines, webhooks: { list: () => [] } as never,
        webhookBase: () => "http://127.0.0.1:8800", botState: () => "ready", timeZone: () => "UTC", visibleBot: () => true,
        emit: () => {}, audit: () => {}, broker: brokerClient(() => null, fetches as unknown as typeof fetch),
      });
      expect(host.manager.service()).toEqual({ available: false, reason: "off" });
      await host.manager.reconcile();
      expect(fetches).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("app-event automation that keeps one conversation", () => {
  it("saves the option, hands it to each run, and turns it off again", async () => {
    const triggers = manager();
    const trigger = await triggers.create({ botId: "bot-1", name: "Order replies", prompt: "Draft a reply.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE", sameConversation: true });
    expect(trigger.sameConversation).toBe(true);
    await broker.deliver(trigger.remote.triggerId!, { subject: "Order #1" }, "msg_same_1");
    await drain(triggers);
    expect(runsOf(trigger.id)[0]).toMatchObject({ eventSource: "app", sameConversation: true });
    expect(manager().get(trigger.id)?.sameConversation).toBe(true);

    expect(await triggers.update(trigger.id, { sameConversation: false })).not.toHaveProperty("sameConversation");
    routines.cancelQueuedWebhook(trigger.id, "test");
    await broker.deliver(trigger.remote.triggerId!, { subject: "Order #2" }, "msg_same_2");
    await drain(triggers);
    expect(runsOf(trigger.id)[0]).toMatchObject({ deliveryId: "msg_same_2", status: "queued" });
    expect(runsOf(trigger.id)[0]).not.toHaveProperty("sameConversation");
  });
});

describe("an app event is admitted only for the live grant and its own active account", () => {
  const reasonOf = async (status: number, message: string, run: () => Promise<unknown>) => {
    try {
      await run();
      expect.fail(`expected ${status}`);
    } catch (error) {
      expect(error).toMatchObject({ status });
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe(message);
    }
  };

  it("refuses the grant before it reads accounts, and an unreadable list is not an empty one", async () => {
    let reads = 0;
    const refused = await admitAppEvent({
      bot: () => ({ name: "Scout", composio: false }), app: "gmail", accountId: gmail,
      connectedApps: async () => { reads += 1; return connected; },
    });
    expect(refused).toEqual({ ok: false, kind: "grant", reason: "Scout no longer has access to Gmail." });
    expect(reads).toBe(0);
    await expect(admitAppEvent({
      bot: () => ({ name: "Scout" }), app: "gmail", accountId: gmail, connectedApps: async () => { throw new Error("short read"); },
    })).rejects.toBeInstanceOf(AppEventInventoryUnavailable);
    const replaced = await admitAppEvent({
      bot: () => ({ name: "Scout" }), app: "gmail", accountId: gmail,
      connectedApps: async () => ({ gmail: { connected: true, accounts: [{ id: "ca_other", alias: "sales", status: "ACTIVE" }] } }),
    });
    expect(replaced).toEqual({ ok: false, kind: "account", reason: "The Gmail account this automation watches is no longer connected." });
    await expect(admitAppEvent({
      bot: () => ({ name: "Scout" }), app: "gmail", accountId: gmail, connectedApps: async () => connected,
    })).resolves.toEqual({ ok: true });
    await expect(connectedAppsForAppEvents(async () => ({ services: connected, complete: false }))).rejects.toBeInstanceOf(AppEventInventoryUnavailable);
    await expect(connectedAppsForAppEvents(async () => ({ services: connected, complete: true }))).resolves.toBe(connected);
  });

  it("rechecks the bot grant after the account lookup", async () => {
    let allowed = true;
    await expect(admitAppEvent({
      bot: () => ({ name: "Scout", composio: allowed }), app: "gmail", accountId: gmail,
      connectedApps: async () => { allowed = false; return connected; },
    })).resolves.toMatchObject({ ok: false, kind: "grant" });
  });

  it("rejects a queued event whose account is expired, revoked, stale, unfinished or replaced, and keeps no preview", async () => {
    const triggers = manager();
    const trigger = await gmailTrigger(triggers);
    const cases = [
      ["EXPIRED", "The Gmail account this automation watches has expired."],
      ["REVOKED", "The Gmail account this automation watches was revoked."],
      ["STALE", "The Gmail account this automation watches is stale."],
      ["PENDING", "The Gmail account this automation watches is not active."],
    ] as const;
    for (const [status] of cases) {
      connected.gmail!.accounts[0]!.status = status;
      await broker.deliver(trigger.remote.triggerId!, { subject: "Order #1042", sender: "j@acme.com" }, `msg_${status}`);
      await drain(triggers);
    }
    connected.gmail = { connected: true, accounts: [{ id: "ca_other", alias: "sales", status: "ACTIVE" }] };
    await broker.deliver(trigger.remote.triggerId!, { subject: "Order #1042", sender: "j@acme.com" }, "msg_replaced");
    await drain(triggers);
    expect(runsOf(trigger.id)).toHaveLength(0);
    expect(triggers.get(trigger.id)?.filtered).toBe(0);
    expect(triggers.attempts().map((attempt) => [attempt.outcome, attempt.reason, attempt.preview])).toEqual([
      ...cases.map(([, reason]) => ["rejected", reason, undefined]),
      ["rejected", "The Gmail account this automation watches is no longer connected.", undefined],
    ]);
  });

  it("rejects before a plain filter when the bot can no longer watch the app, including when the bot record is gone", async () => {
    const slack = broker.account(owner.userId, "slack");
    connected.slack = { connected: true, accounts: [{ id: slack, status: "ACTIVE" }] };
    let bot: { name: string; connectorTools?: Record<string, { tools: "*" }> } | null = { name: "Bot", connectorTools: { slack: { tools: "*" } } };
    const triggers = manager({ bot: () => bot });
    const trigger = await triggers.create({ botId: "bot-1", name: "Urgent", prompt: "Tell me.", app: "slack", event: "SLACK_CHANNEL_MESSAGE_RECEIVED", filter: { text: "urgent" } });
    bot = { name: "Bot", connectorTools: { gmail: { tools: "*" } } };
    await broker.deliver(trigger.remote.triggerId!, { text: "lunch?", user: "ada" }, "msg_lunch");
    await drain(triggers);
    expect(runsOf(trigger.id)).toHaveLength(0);
    expect(triggers.get(trigger.id)?.filtered).toBe(0);
    expect(triggers.attempts().map((attempt) => [attempt.outcome, attempt.reason, attempt.preview])).toEqual([
      ["rejected", "Bot no longer has access to Slack.", undefined],
    ]);

    bot = { name: "Bot" };
    await triggers.reconcile();
    expect(triggers.get(trigger.id)?.problem).toBeUndefined();
    bot = null;
    await broker.deliver(trigger.remote.triggerId!, { text: "URGENT: the site is down", user: "bo" }, "msg_urgent");
    await drain(triggers);
    expect(runsOf(trigger.id)).toHaveLength(0);
    expect(triggers.attempts().at(-1)).toMatchObject({ outcome: "rejected", reason: "The bot no longer has access to Slack." });
    expect(triggers.attempts().at(-1)?.preview).toBeUndefined();
  });

  it("leaves the event unacked while connected apps cannot be read, then accepts it once", async () => {
    let readable = true;
    const triggers = manager({ connectedApps: async () => { if (!readable) throw new Error("short read"); return connected; } });
    const trigger = await gmailTrigger(triggers);
    await broker.deliver(trigger.remote.triggerId!, { subject: "Order #1042", sender: "j@acme.com" }, "msg_held");
    readable = false;
    for (let attempt = 0; attempt < 5; attempt += 1) await expect(triggers.pollOnce(undefined, 0)).rejects.toThrow(/could not be checked/i);
    expect(runsOf(trigger.id)).toHaveLength(0);
    expect(triggers.attempts()).toEqual([]);
    expect(broker.harness.d1.rows("SELECT * FROM events WHERE acked_at IS NULL")).toHaveLength(1);
    readable = true;
    await triggers.pollOnce(undefined, 0);
    expect(runsOf(trigger.id)).toHaveLength(1);
    expect(runsOf(trigger.id)[0]).toMatchObject({ eventSource: "app", deliveryId: "msg_held" });
  });

  it("refuses a test run before the service or a local run, and a self-hosted server still tests only here", async () => {
    const calls: string[] = [];
    let readable = true;
    let bot: { name: string; connectorTools?: Record<string, { tools: "*" }> } = { name: "Bot", connectorTools: { gmail: { tools: "*" } } };
    let service: ReturnType<AppTriggerManagerOptions["service"]> = { available: true };
    const triggers = manager({
      bot: () => bot,
      service: () => service,
      connectedApps: async () => { if (!readable) throw new Error("short read"); return connected; },
      broker: brokerClient(() => ({ url: broker.url, token: owner.token }), (input, init) => {
        calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
        return fetch(input, init);
      }),
    });
    const trigger = await gmailTrigger(triggers);
    const tested = () => calls.filter((call) => call === "POST /v1/events/test");

    readable = false;
    await reasonOf(503, "Connected apps could not be checked.", () => triggers.runNow(trigger.id));
    expect(runsOf(trigger.id)).toHaveLength(0);
    expect(tested()).toEqual([]);

    readable = true;
    connected.gmail!.accounts[0]!.status = "EXPIRED";
    await reasonOf(403, "The Gmail account this automation watches has expired.", () => triggers.runNow(trigger.id));
    connected.gmail!.accounts[0]!.status = "REVOKED";
    await reasonOf(403, "The Gmail account this automation watches was revoked.", () => triggers.runNow(trigger.id));
    connected.gmail!.accounts[0]!.status = "ACTIVE";
    bot = { name: "Bot", connectorTools: {} };
    await reasonOf(403, "Bot no longer has access to Gmail.", () => triggers.runNow(trigger.id));
    expect(runsOf(trigger.id)).toHaveLength(0);
    expect(tested()).toEqual([]);

    bot = { name: "Bot", connectorTools: { gmail: { tools: "*" } } };
    service = { available: false, reason: "self-hosted" };
    calls.length = 0;
    await expect(triggers.runNow(trigger.id)).resolves.toMatchObject({ via: "here" });
    expect(runsOf(trigger.id)).toHaveLength(1);
    expect(calls).toEqual([]);
    readable = false;
    await reasonOf(503, "Connected apps could not be checked.", () => triggers.runNow(trigger.id));
    expect(runsOf(trigger.id)).toHaveLength(1);
    expect(calls).toEqual([]);
  });

  it("saves a refused automation without a service copy, and restoring one does not make the copy again", async () => {
    let bot: { name: string; composio?: boolean } = { name: "Bot", composio: false };
    const triggers = manager({ bot: () => bot });
    const refused = await gmailTrigger(triggers);
    expect(refused.remote.triggerId).toBeUndefined();
    expect(refused.problem?.kind).toBe("error");
    expect(broker.harness.composio.instances.size).toBe(0);
    await triggers.remove(refused.id);

    bot = { name: "Bot" };
    const trigger = await gmailTrigger(triggers);
    await triggers.remove(trigger.id);
    expect(broker.harness.composio.instances.size).toBe(0);
    bot = { name: "Bot", composio: false };
    const restored = await triggers.restore(trigger.id);
    expect(restored).toMatchObject({ id: trigger.id, remote: { state: "error" }, problem: { kind: "error" } });
    expect(restored?.remote.triggerId).toBeUndefined();
    expect(broker.harness.composio.instances.size).toBe(0);
    await triggers.remove(restored!.id);

    bot = { name: "Bot" };
    const second = await gmailTrigger(triggers);
    await triggers.remove(second.id);
    connected.gmail!.accounts[0]!.status = "REVOKED";
    const revoked = await triggers.restore(second.id);
    expect(revoked).toMatchObject({ id: second.id, remote: { state: "pending" }, problem: { kind: "reconnect" } });
    expect(revoked?.remote.triggerId).toBeUndefined();
    expect(broker.harness.composio.instances.size).toBe(0);
  });

  it("does not rebuild or switch a copy while accounts cannot be read, and switches a shared copy off only when nobody admitted still wants it", async () => {
    let readable = true;
    const grants: Record<string, { name: string; connectorTools: Record<string, { tools: "*" }> }> = {
      "bot-1": { name: "One", connectorTools: { gmail: { tools: "*" } } },
      "bot-2": { name: "Two", connectorTools: { gmail: { tools: "*" } } },
    };
    const triggers = manager({
      bot: (botId) => grants[botId],
      connectedApps: async () => { if (!readable) throw new Error("short read"); return connected; },
    });
    const client = brokerClient(() => ({ url: broker.url, token: owner.token }));
    const first = await gmailTrigger(triggers);
    const twin = await triggers.create({ botId: "bot-2", name: "Twin", prompt: "Log it.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE", filter: { from: "acme.com", subject: "order" } });
    const copy = first.remote.triggerId!;
    expect(twin.remote.triggerId).toBe(copy);
    const enabled = async () => (await client.inventory()).triggers.find((binding) => binding.triggerId === copy)?.enabled;

    readable = false;
    await triggers.reconcile();
    expect(await enabled()).toBe(true);
    expect(broker.harness.composio.instances.has(copy)).toBe(true);
    await client.remove(copy);
    await triggers.reconcile();
    expect(triggers.get(first.id)?.remote.triggerId).toBe(copy);
    expect(triggers.get(twin.id)?.remote.triggerId).toBe(copy);
    expect(broker.harness.composio.instances.has(copy)).toBe(false);
    expect(triggers.get(first.id)?.problem).toBeUndefined();

    readable = true;
    await triggers.reconcile();
    const healed = triggers.get(first.id)!;
    expect(healed.remote.state).toBe("active");
    expect(healed.remote.triggerId).not.toBe(copy);
    expect(broker.harness.composio.instances.has(healed.remote.triggerId!)).toBe(true);
    expect(triggers.get(twin.id)?.remote.triggerId).toBe(healed.remote.triggerId);

    const shared = healed.remote.triggerId!;
    const sharedEnabled = async () => (await client.inventory()).triggers.find((binding) => binding.triggerId === shared)?.enabled;
    grants["bot-1"] = { name: "One", connectorTools: { slack: { tools: "*" } } };
    await triggers.reconcile();
    expect(await sharedEnabled()).toBe(true);
    expect(triggers.get(first.id)?.problem).toMatchObject({ kind: "error", text: "One no longer has access to Gmail." });
    expect(triggers.get(twin.id)?.problem).toBeUndefined();

    grants["bot-2"] = { name: "Two", connectorTools: {} };
    await triggers.reconcile();
    expect(await sharedEnabled()).toBe(false);
    expect(triggers.get(twin.id)?.problem).toMatchObject({ kind: "error" });
    grants["bot-2"] = { name: "Two", connectorTools: { gmail: { tools: "*" } } };
    await triggers.reconcile();
    expect(await sharedEnabled()).toBe(true);
    expect(triggers.get(twin.id)?.problem).toBeUndefined();
    expect(triggers.get(first.id)?.enabled).toBe(true);

    connected.gmail!.accounts[0]!.status = "STALE";
    await broker.deliver(shared, { subject: "Order #1042", sender: "j@acme.com" }, "msg_stale");
    await drain(triggers);
    expect(runsOf(first.id)).toHaveLength(0);
    expect(runsOf(twin.id)).toHaveLength(0);
    expect(triggers.attempts().map((attempt) => [attempt.outcome, attempt.reason, attempt.preview]).sort()).toEqual([
      ["rejected", "One no longer has access to Gmail.", undefined],
      ["rejected", "The Gmail account this automation watches is stale.", undefined],
    ]);
    await triggers.reconcile();
    expect(await sharedEnabled()).toBe(false);
    expect(triggers.get(twin.id)?.problem?.kind).toBe("reconnect");
  });
});

describe("a queued app event is checked again before it starts", () => {
  function livePair() {
    let availability: "busy" | "ready" = "busy";
    let readable = true;
    const started: string[] = [];
    const bots: Record<string, { id: string; name: string; color: string; connectorTools?: Record<string, { tools: "*" }> } | null> = {
      scout: { id: "scout", name: "Scout", color: "#000", connectorTools: { gmail: { tools: "*" } } },
    };
    const live = new RoutineManager({
      file: join(dir, "live-routines.json"),
      botState: () => availability,
      createTask: () => ({ threadId: "thread-run" }),
      startTurn: async () => { started.push("turn"); },
    });
    const host = createAppTriggerHost({
      file: join(dir, "live-app-triggers.json"),
      store: { bot: (id: string) => bots[id] ?? null } as never,
      connectionMode: () => "managed",
      access: () => ({ url: broker.url, token: owner.token }),
      connectedApps: async () => { if (!readable) throw new Error("short read"); return connected; },
      routines: () => live,
      webhooks: { list: () => [] } as never,
      webhookBase: () => "http://127.0.0.1:8800",
      botState: () => availability,
      timeZone: () => "UTC",
      visibleBot: () => true,
      emit: () => {},
      audit: () => {},
    });
    return {
      live, host, started, bots,
      setAvailability: (value: typeof availability) => { availability = value; },
      setReadable: (value: boolean) => { readable = value; },
    };
  }

  it("fails a queued event after the grant is taken, keeps its receipt, and does not fold a later event into it", async () => {
    const { live, host, started, bots, setAvailability } = livePair();
    try {
      const trigger = await host.manager.create({ botId: "scout", name: "Order replies", prompt: "Draft a reply.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE" });
      await broker.deliver(trigger.remote.triggerId!, { subject: "Order #9", sender: "j@acme.com" }, "msg_queued");
      await host.manager.pollOnce(undefined, 0);
      await Promise.resolve();
      const queued = live.listRuns().find((run) => run.routineId === trigger.id)!;
      const prompt = queued.prompt;
      expect(queued).toMatchObject({ status: "queued", eventSource: "app", deliveryId: "msg_queued" });
      const receipt = live.webhookRunReceipt(trigger.id, "msg_queued");
      expect(receipt?.id).toBe(queued.id);

      bots.scout = { id: "scout", name: "Scout", color: "#000", connectorTools: { slack: { tools: "*" } } };
      await broker.deliver(trigger.remote.triggerId!, { subject: "Order #10", sender: "j@acme.com" }, "msg_later");
      await host.manager.pollOnce(undefined, 0);
      expect(live.listRuns().filter((run) => run.routineId === trigger.id)).toHaveLength(1);
      expect(live.listRuns().find((run) => run.id === queued.id)?.prompt).toBe(prompt);
      expect(host.manager.attempts().at(-1)).toMatchObject({ outcome: "rejected", reason: "Scout no longer has access to Gmail." });
      expect(host.manager.attempts().at(-1)?.preview).toBeUndefined();

      setAvailability("ready");
      await live.tick();
      expect(started).toEqual([]);
      expect(live.listRuns().find((run) => run.id === queued.id)).toMatchObject({ status: "failed", error: "Scout no longer has access to Gmail." });
      expect(live.webhookRunReceipt(trigger.id, "msg_queued")?.id).toBe(receipt!.id);
      expect(live.listRuns().find((run) => run.id === queued.id)?.prompt).toBe(prompt);

      await host.manager.receive([{
        seq: 99, id: "msg_queued", kind: "message", triggerId: trigger.remote.triggerId!, receivedAt: Date.now(),
        event: { id: "msg_queued", data: { subject: "Order #9 changed", sender: "j@acme.com" } },
      }], 99);
      expect(live.listRuns().filter((run) => run.routineId === trigger.id)).toHaveLength(1);
      expect(live.listRuns().find((run) => run.id === queued.id)?.prompt).toBe(prompt);
      expect(host.manager.attempts().at(-1)).toMatchObject({ outcome: "duplicate", runId: receipt!.id });
    } finally {
      live.close();
    }
  });

  it("keeps a queued event waiting while accounts cannot be read, then starts it once", async () => {
    const { live, host, started, setAvailability, setReadable } = livePair();
    try {
      const trigger = await host.manager.create({ botId: "scout", name: "Order replies", prompt: "Draft a reply.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE" });
      await broker.deliver(trigger.remote.triggerId!, { subject: "Order #9", sender: "j@acme.com" }, "msg_wait");
      await host.manager.pollOnce(undefined, 0);
      await Promise.resolve();
      const queued = live.listRuns().find((run) => run.deliveryId === "msg_wait")!;
      setReadable(false);
      setAvailability("ready");
      await live.tick();
      expect(started).toEqual([]);
      expect(live.listRuns().find((run) => run.id === queued.id)?.status).toBe("queued");
      expect(live.webhookRunReceipt(trigger.id, "msg_wait")?.id).toBe(queued.id);

      setReadable(true);
      await live.tick();
      expect(started).toEqual(["turn"]);
      expect(live.listRuns().find((run) => run.id === queued.id)).toMatchObject({ status: "running", threadId: "thread-run" });
    } finally {
      live.close();
    }
  });

  it("fails an app event whose automation is gone, and starts one whose grant and account still hold", async () => {
    const { live, host, started, setAvailability } = livePair();
    try {
      const gone = live.enqueueWebhook({
        webhookId: "gone", webhookName: "Mail", prompt: "Draft.", botId: "scout", runOn: "komabot", deliveryId: "gone-1", receivedAt: Date.now(), eventSource: "app",
      });
      await Promise.resolve();
      setAvailability("ready");
      await live.tick();
      expect(live.listRuns().find((run) => run.id === gone.id)).toMatchObject({ status: "failed", error: "The app automation no longer exists." });
      expect(live.webhookRunReceipt("gone", "gone-1")?.id).toBe(gone.id);
      expect(started).toEqual([]);

      const trigger = await host.manager.create({ botId: "scout", name: "Order replies", prompt: "Draft a reply.", app: "gmail", event: "GMAIL_NEW_GMAIL_MESSAGE" });
      await broker.deliver(trigger.remote.triggerId!, { subject: "Order #3", sender: "j@acme.com" }, "msg_ok");
      await host.manager.pollOnce(undefined, 0);
      await Promise.resolve();
      expect(started).toEqual(["turn"]);
      expect(live.listRuns().find((run) => run.deliveryId === "msg_ok")).toMatchObject({ status: "running", eventSource: "app" });
    } finally {
      live.close();
    }
  });
});
