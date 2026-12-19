import type { ThreadRows } from "./message-db.ts";
import type { Message, StoreChange } from "./store.ts";

export function taskCountsAsBotUnread(task: { unread?: boolean; routineRunId?: string }): boolean {
  return Boolean(task.unread) && !task.routineRunId;
}

export interface ThreadState {
  messages: Message[];
  activeLeafId: string | null;
}

/** A conversation nobody read or wrote for this long gives its parsed transcript back; the next read reloads it from messages.db. */
export const THREAD_IDLE_MS = 10 * 60_000;
const SWEEP_EVERY_MS = 60_000;

export class ThreadCache {
  private entries = new Map<string, { state: ThreadState; usedAt: number }>();
  private sweptAt = Date.now();
  private readonly busyThreadIds: () => ReadonlySet<string>;

  constructor(busyThreadIds: () => ReadonlySet<string>) {
    this.busyThreadIds = busyThreadIds;
  }

  get(threadId: string): ThreadState | undefined {
    const now = Date.now();
    this.sweep(now);
    const entry = this.entries.get(threadId);
    if (entry) entry.usedAt = now;
    return entry?.state;
  }

  /** Rows stored without a parentId chain onto the row before them. */
  load(threadId: string, rows: ThreadRows): ThreadState {
    const state = threadState(rows);
    this.entries.set(threadId, { state, usedAt: Date.now() });
    return state;
  }

  /** Publish a state a caller built off to the side; the next read sees it without a database round trip. */
  set(threadId: string, state: ThreadState): void {
    this.entries.set(threadId, { state, usedAt: Date.now() });
  }

  peek(threadId: string): ThreadState | undefined {
    return this.entries.get(threadId)?.state;
  }

  delete(threadId: string): void {
    this.entries.delete(threadId);
  }

  get size(): number {
    return this.entries.size;
  }

  private sweep(now: number): void {
    if (now - this.sweptAt < SWEEP_EVERY_MS) return;
    this.sweptAt = now;
    let busy: ReadonlySet<string> | undefined;
    for (const [threadId, entry] of this.entries) {
      if (now - entry.usedAt < THREAD_IDLE_MS) continue;
      busy ??= this.busyThreadIds();
      if (!busy.has(threadId)) this.entries.delete(threadId);
    }
  }
}

function threadState(rows: ThreadRows): ThreadState {
  const { messages } = rows;
  let prev: string | null = null;
  for (const m of messages) {
    if (m.parentId === undefined) m.parentId = prev;
    prev = m.id;
  }
  return { messages, activeLeafId: rows.activeLeafId || (messages.at(-1)?.id ?? null) };
}

type Activity = { updatedAt?: number; lastThreadOrderAt?: number };

export function noteThreadActivity(task: Activity, at: number, forOrder: boolean, orderAt: number): void {
  task.updatedAt = Math.max(task.updatedAt ?? 0, at);
  if (forOrder) task.lastThreadOrderAt = Math.max(task.lastThreadOrderAt ?? 0, orderAt);
}

export class ThreadPublication {
  readonly events: StoreChange[] = [];
  private drafts = new Map<string, ThreadState>();
  private activity = new Map<Activity, Activity>();

  private cache: ThreadCache;

  constructor(cache: ThreadCache) { this.cache = cache; }

  thread(id: string, read: () => ThreadRows): ThreadState {
    const existing = this.drafts.get(id);
    if (existing) return existing;
    const live = this.cache.peek(id);
    const draft = live ? { ...live, messages: live.messages.slice() } : threadState(read());
    this.drafts.set(id, draft);
    return draft;
  }

  noteActivity(task: Activity, at: number, forOrder: boolean, orderAt: number): void {
    const draft = this.activity.get(task) ?? { updatedAt: task.updatedAt, lastThreadOrderAt: task.lastThreadOrderAt };
    noteThreadActivity(draft, at, forOrder, orderAt);
    this.activity.set(task, draft);
  }

  install(): void {
    for (const [id, draft] of this.drafts) this.cache.set(id, draft);
    for (const [task, draft] of this.activity) Object.assign(task, draft);
  }

  flush(deliver: (event: StoreChange) => void): void {
    for (const event of this.events) deliver(event);
  }
}

type TaskActivity = Activity & { threadId: string; createdAt: number };

export function threadActivityRepair(tasks: TaskActivity[], latestMessageAts: (ids: string[], order?: boolean) => Map<string, number>) {
  const ids = tasks.map((task) => task.threadId);
  const latest = latestMessageAts(ids);
  const latestOrder = latestMessageAts(ids, true);
  return (task: TaskActivity): boolean => {
    const fromMessages = latest.get(task.threadId);
    const updatedAt = fromMessages !== undefined && (task.updatedAt === undefined || fromMessages > task.updatedAt)
      ? fromMessages : task.updatedAt ?? task.createdAt;
    const fromOrder = latestOrder.get(task.threadId);
    const lastThreadOrderAt = fromOrder === undefined ? task.lastThreadOrderAt : Math.max(task.lastThreadOrderAt ?? task.createdAt, fromOrder);
    const changed = task.updatedAt !== updatedAt || task.lastThreadOrderAt !== lastThreadOrderAt;
    Object.assign(task, { updatedAt, lastThreadOrderAt });
    return changed;
  };
}
