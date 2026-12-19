// With `wait` and the `version` a previous read returned, the request is held until the job changes or the wait runs out.
import { createHash } from "node:crypto";
import type { RequestAuth } from "../request-auth.ts";
import type { SessionRegistry } from "../sessions.ts";
import type { Viewer, VisibleSet } from "../bot-visibility.ts";
import { queuedChannelSends } from "../channel-queue.ts";
import type { Coordinator } from "../coordinator.ts";
import { jobView, type ConversationState, type JobScope, type JobView } from "../job-view.ts";
import { hasQueuedSteeredMessages } from "../steer-queue.ts";
import type { Store } from "../store.ts";
import { PASS, type RouteHandler } from "./table.ts";

/** Clients ask again with the version they got. */
export const JOB_WAIT_MAX_MS = 25_000;
const RECHECK_MS = 2_000;
const SETTLE_MS = 150;

export interface JobRouteDeps {
  store: Pick<Store, "bot" | "botByThread" | "groupByThread" | "taskByThread" | "groupTaskByThread" | "onChange">;
  coordinator: Pick<Coordinator, "job" | "node" | "stopHandoff">;
  /** Why this reader may not write in this conversation (a personal Cloud guest, only a conversation they started), or null. */
  sourceWriteRefusal?(auth: RequestAuth, threadId: string): string | null;
  /** Why this reader may not stop this hand-off. `handoff` is the root the hand-off belongs to, not the conversation's current turn. */
  stopRefusal?(auth: RequestAuth, threadId: string, handoff: { rootId: string; rootThreadId: string }): string | null;
  groupThreadIsWorking(groupId: string, threadId: string): boolean;
  viewerFor(auth: RequestAuth): Viewer;
  visibleTo(viewer: Viewer): VisibleSet;
  /** A held read outlives its start: the session is asked again before it answers. */
  sessions: Pick<SessionRegistry, "isLive">;
  addressedActivity?(threadId: string, auth: RequestAuth, visible: VisibleSet): unknown[];
  now?: () => number;
  recheckMs?: number;
}

export function createJobRoutes(deps: JobRouteDeps): RouteHandler {
  const { store, coordinator } = deps;
  const now = deps.now ?? Date.now;

  const conversationOf = (threadId: string): ConversationState | null => {
    const bot = store.botByThread(threadId);
    if (bot) {
      const task = store.taskByThread(bot.id, threadId);
      return {
        kind: "bot", busy: task?.busy === true || task?.activity === "working" || task?.activity === "parked.computer",
        ...(task?.activity ? { activity: task.activity } : {}), queued: hasQueuedSteeredMessages(bot.id, threadId) ? 1 : 0,
      };
    }
    const group = store.groupByThread(threadId);
    return group ? { kind: "room", busy: deps.groupThreadIsWorking(group.id, threadId), queued: queuedChannelSends(threadId) } : null;
  };

  const read = (threadId: string, scope: JobScope, since: number, full: boolean, visible: VisibleSet, auth: RequestAuth, projection?: "desktop-room" | "exchanges"): JobView | null => {
    const conversation = conversationOf(threadId);
    if (!conversation) return null;
    const owner = store.botByThread(threadId);
    const { scopes, rows } = coordinator.job(threadId, since, owner?.id);
    const relevant = projection === "exchanges" ? rows.filter((row) =>
      row.assignee.destination.threadId === threadId
      || (handedOutFrom(threadId, row.id) && !store.bot(row.assignee.botId)?.hidden && visible.thread(row.assignee.destination.threadId))) : rows;
    const view = jobView({
      threadId, scope, since, now: now(), scopes, rows: relevant, conversation, full,
      ...(projection === "exchanges" ? { canStop: (id: string) => {
        const node = handedOutFrom(threadId, id);
        if (!node || node.groupId || (auth.kind === "loopback" && auth.trust === "service")) return false;
        const root = coordinator.node(node.rootId);
        return Boolean(root && visible.thread(root.threadId)
          && deps.stopRefusal && !deps.sourceWriteRefusal?.(auth, threadId)
          && !deps.sourceWriteRefusal?.(auth, root.threadId)
          && !deps.stopRefusal(auth, threadId, { rootId: root.id, rootThreadId: root.threadId }));
      } } : {}),
      ...(projection === "desktop-room" ? { projection } : {}),
      activityOf: (row) => row.assignee.destination.groupId
        ? store.bot(row.assignee.botId)?.activity
        : store.taskByThread(row.assignee.botId, row.assignee.destination.threadId)?.activity,
      nameOf: (botId) => store.bot(botId)?.name,
      titleOf: (row) => row.assignee.destination.groupId
        ? store.groupTaskByThread(row.assignee.destination.groupId, row.assignee.destination.threadId)?.title
        : store.taskByThread(row.assignee.botId, row.assignee.destination.threadId)?.title,
      visible: (thread) => visible.thread(thread),
    });
    if (projection !== "exchanges" || !deps.addressedActivity) return view;
    const addressed = deps.addressedActivity(threadId, auth, visible);
    return { ...view, addressed, version: createHash("sha256").update(view.version).update(JSON.stringify(addressed)).digest("hex") };

  };

  /** A hand-off made under this conversation's own turns, deeper ones included; never a turn that runs in it. */
  const handedOutFrom = (threadId: string, id: string) => {
    const node = coordinator.node(id);
    if (!node?.parentId || node.threadId === threadId) return undefined;
    let parent = coordinator.node(node.parentId);
    for (let hops = 0; parent && hops < 64; hops++) {
      if (parent.threadId === threadId) return node;
      parent = parent.parentId ? coordinator.node(parent.parentId) : undefined;
    }
    return undefined;
  };

  const stop: RouteHandler = async ({ path, method, auth, res, json }) => {
    const m = /^\/api\/threads\/([\w-]+)\/job\/([\w-]+)\/stop$/.exec(path);
    if (!m || method !== "POST") return PASS;
    const threadId = m[1]!;
    const id = m[2]!;
    // A bot shell on a shared server is service-trust loopback. This path is not in SERVICE_ALLOW; a service-trust
    // caller that reaches the handler anyway gets the same 404 as a missing hand-off and stops nothing.
    if (auth.kind === "loopback" && auth.trust === "service") return json(res, 404, { error: "no such hand-off in this conversation" });
    const visible = deps.visibleTo(deps.viewerFor(auth));
    const node = visible.thread(threadId) ? handedOutFrom(threadId, id) : undefined;
    if (!node || node.groupId || !visible.thread(node.threadId)) return json(res, 404, { error: "no such hand-off in this conversation" });
    const root = coordinator.node(node.rootId);
    if (root && !visible.thread(root.threadId)) return json(res, 404, { error: "no such hand-off in this conversation" });
    // Security invariant: the desktop hides this control when the reader cannot write. The route still requires it,
    // on the conversation the stop names and on the root's conversation when that is a different one.
    const blocked = (conversationId: string) => deps.sourceWriteRefusal?.(auth, conversationId) ?? null;
    const sourceBlocked = blocked(threadId);
    if (sourceBlocked) return json(res, 403, { error: sourceBlocked, code: "stop_not_yours" });
    // Security invariant: no stop rule means the stop is refused. An omitted callback must not allow it.
    if (!deps.stopRefusal) return json(res, 403, { error: "This stop is not available.", code: "stop_not_yours" });
    if (!root) return json(res, 403, { error: "This stop is not available.", code: "stop_not_yours" });
    const rootBlocked = root.threadId === threadId ? null : blocked(root.threadId);
    if (rootBlocked) return json(res, 403, { error: rootBlocked, code: "stop_not_yours" });
    // Security invariant: the rule sees this hand-off's root. The conversation's current turn is not authority for it.
    const notYours = deps.stopRefusal(auth, threadId, { rootId: root.id, rootThreadId: root.threadId });
    if (notYours) return json(res, 403, { error: notYours, code: "stop_not_yours" });
    const outcome = coordinator.stopHandoff(id);
    if (!outcome) return json(res, 404, { error: "no such hand-off in this conversation" });
    return json(res, 200, { ok: true, outcome: outcome === "ended" ? "already-ended" : "stopped" });
  };

  return async (ctx) => {
    const { res, url, path, method, auth, json } = ctx;
    if (path.endsWith("/stop")) return stop(ctx);
    const m = /^\/api\/threads\/([\w-]+)\/job$/.exec(path);
    if (!m || method !== "GET") return PASS;
    const threadId = m[1]!;
    const params = url.searchParams;
    const scope = params.get("scope") ?? "job";
    if (scope !== "job" && scope !== "turn") return json(res, 400, { error: "scope must be job or turn" });
    const number = (name: string, max: number) => {
      const raw = params.get(name);
      if (raw === null || raw === "") return 0;
      const value = Number(raw);
      return Number.isSafeInteger(value) && value >= 0 && value <= max ? value : null;
    };
    const sinceParam = number("since", Number.MAX_SAFE_INTEGER);
    const wait = number("wait", JOB_WAIT_MAX_MS);
    const projectionParam = params.get("projection");
    if (sinceParam === null) return json(res, 400, { error: "since must be a server time in milliseconds" });
    if (wait === null) return json(res, 400, { error: `wait must be 0 to ${JOB_WAIT_MAX_MS} milliseconds` });
    if (projectionParam !== null && projectionParam !== "desktop-room" && projectionParam !== "exchanges") return json(res, 400, { error: "invalid job projection" });
    const projection = projectionParam ?? undefined;
    // No `since`: the work open now. A waiter passes back the since it got, so its job does not move under it.
    const since = params.has("since") ? sinceParam : now();
    const full = params.get("full") === "1";
    const known = params.get("version") ?? "";
    const visible = deps.visibleTo(deps.viewerFor(auth));
    if (!visible.thread(threadId)) return json(res, 404, { error: "no such conversation" });
    const view = read(threadId, scope, since, full, visible, auth, projection);
    if (!view) return json(res, 404, { error: "no such conversation" });
    if (!wait || view.version !== known) return json(res, 200, view);

    const held = await new Promise<{ view: JobView | null } | { error: unknown }>((answer) => {
      let settleTimer: ReturnType<typeof setTimeout> | undefined;
      let done = false;
      const finish = (next: { view: JobView | null } | { error: unknown }) => {
        if (done) return;
        done = true;
        clearTimeout(settleTimer);
        clearTimeout(deadline);
        clearInterval(recheck);
        unsubscribe();
        res.off("close", abandoned);
        answer(next);
      };
      const look = (always: boolean) => {
        if (done) return;
        let next: JobView | null;
        try { next = read(threadId, scope, since, full, visible, auth, projection); } catch (error) { return finish({ error }); }
        if (always || !next || next.version !== known) finish({ view: next });
      };
      const abandoned = () => finish({ view: null });
      const unsubscribe = store.onChange(() => {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => look(false), SETTLE_MS);
      });
      const recheck = setInterval(() => look(false), deps.recheckMs ?? RECHECK_MS);
      const deadline = setTimeout(() => look(true), wait);
      res.on("close", abandoned);
    });
    if (res.writableEnded || res.destroyed) return;
    if ("error" in held) throw held.error;
    if (!held.view) return json(res, 404, { error: "no such conversation" });
    // The hold may have outlived a sign-out or an audience change: authorize again.
    if (auth.kind === "session" && !deps.sessions.isLive(auth.session.id)) {
      return json(res, 401, { error: "unauthorized: this session has expired or was revoked" });
    }
    const visibleNow = deps.visibleTo(deps.viewerFor(auth));
    const fresh = visibleNow.thread(threadId) ? read(threadId, scope, since, full, visibleNow, auth, projection) : null;
    if (!fresh) return json(res, 404, { error: "no such conversation" });
    return json(res, 200, fresh);
  };
}
