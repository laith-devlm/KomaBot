import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "@/state/api";
import { t } from "@/lib/i18n";
import { BotAvatar } from "./Avatar";
import { participantStatus } from "./TurnPresence";
import { useStoreSelector } from "@/state/store-select";
import { useTurnLive } from "@/state/turn-status";

/** The fields this control reads from the job the conversation already returns. */
export interface StoppableAssignment {
  id: string;
  parentId?: string;
  groupId?: string;
  threadId: string;
  status: string;
  botName: string;
  botId?: string;
  queueId?: string;
  turnId?: string;
  canStop?: boolean;
  threadTitle?: string;
  question?: string;
  result?: string;
}

const OPEN = new Set(["queued", "running", "waiting", "needs_input", "resume"]);
/** The job route holds a read for at most this long. */
const JOB_WAIT_MS = 25_000;
const RETRY_MS = 2_000;
const LABEL_CLIP = 48;

interface JobSnapshot {
  nodes?: StoppableAssignment[];
  addressed?: StoppableAssignment[];
  version?: string;
  since?: number;
}

interface StopResult {
  outcome?: string;
}

/** Hand-offs the stop route can accept: under this conversation, not its own turn, not room work, and still open. */
export function stoppableNodes(nodes: readonly StoppableAssignment[], threadId: string): StoppableAssignment[] {
  return nodes.filter((node) => Boolean(node.parentId) && node.threadId !== threadId && OPEN.has(node.status));
}

export function assignmentStopPath(threadId: string, assignmentId: string): string {
  return `/api/threads/${threadId}/job/${assignmentId}/stop`;
}

/** The stopped hand-off and the work it had handed on leave the list. */
export function withoutStopped(nodes: readonly StoppableAssignment[], id: string): StoppableAssignment[] {
  const gone = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const node of nodes) {
      if (node.parentId && gone.has(node.parentId) && !gone.has(node.id)) {
        gone.add(node.id);
        grew = true;
      }
    }
  }
  return nodes.filter((node) => !gone.has(node.id));
}

function flat(text: string | undefined): string {
  return text?.replace(/\s+/g, " ").trim() ?? "";
}

function clip(text: string): string {
  return text.length <= LABEL_CLIP ? text : `${text.slice(0, LABEL_CLIP - 1)}…`;
}

function named(node: StoppableAssignment): string {
  const title = flat(node.threadTitle);
  return title ? `${node.botName} · ${clip(title)}` : node.botName;
}

export function assignmentLabel(node: StoppableAssignment, rows: readonly StoppableAssignment[]): string {
  const name = named(node);
  const peers = rows.filter((row) => named(row) === name);
  if (peers.length < 2) return name;
  const question = flat(node.question);
  if (question && peers.filter((row) => flat(row.question) === question).length === 1) return `${name} · ${clip(question)}`;
  return `${name} · ${peers.indexOf(node) + 1}`;
}

function statusWord(status: string): string {
  if (status === "queued" || status === "resume") return t("chat.stopQueued");
  if (status === "running") return t("chat.stopWorking");
  return t("chat.stopWaiting");
}

function problemText(error: unknown, fallback: "chat.stopWorkFailed" | "chat.stopWorkLoadFailed"): string {
  return error instanceof ApiError && error.message ? error.message : t(fallback);
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    signal.addEventListener("abort", finish);
  });
}

function ParticipantActivity({ node, label, pending, onStop }: {
  node: StoppableAssignment; label: string; pending: boolean; onStop(id: string): void;
}) {
  const bot = useStoreSelector((state) => state.bots.find((candidate) => candidate.id === node.botId));
  const live = useTurnLive(node.turnId ? node.threadId : undefined);
  const phase = node.status === "running" && node.turnId && live.turnId === node.turnId && !live.ended ? live.status?.activity : undefined;
  const status = phase ? participantStatus(phase) : statusWord(node.status);
  const mood = phase === "thinking" ? "thinking" : node.status === "running" ? "working" : "idle";
  return <div data-participant-operation={node.id} className="flex flex-col items-start gap-1">
    <div className="flex min-w-0 items-center gap-2 text-[13px]">
      <BotAvatar bot={bot ?? { name: node.botName, color: "green" }} state={mood} size={24} forward={false} trackPointer={false} />
      <bdi className="min-w-0 truncate font-medium bot-identity" data-bot-color={bot?.color}>{node.botName}</bdi>
      <span className="text-ink-secondary">{status}</span>
      {node.canStop !== false && <button type="button" className="ui-pill max-w-48 truncate" data-assignment-stop={node.id}
        disabled={pending} onClick={() => onStop(node.id)}>{t("chat.stopWork", { name: label })}</button>}
    </div>
    {node.question && <p className="break-words text-[12px] text-ink-secondary" data-assignment-question={node.id}>{node.question}</p>}
  </div>;
}

export function AssignmentStopList({ threadId, nodes, notice, pending, onStop }: {
  threadId: string;
  nodes: readonly StoppableAssignment[];
  notice?: string;
  pending?: ReadonlySet<string>;
  onStop: (id: string) => void;
}) {
  const rows = stoppableNodes(nodes, threadId);
  if (!rows.length && !notice) return null;
  return <div className="flex flex-col items-start gap-2" data-assignment-stops="">
    {notice && <p className="text-[12px] text-danger" role="status">{notice}</p>}
    {rows.map((node) => <ParticipantActivity key={node.id} node={node} label={assignmentLabel(node, rows)}
      pending={pending?.has(node.id) === true} onStop={onStop} />)}
  </div>;
}

/** Asks the conversation's job for open hand-offs and stops one by the id that job returned. */
export function AssignmentStops({ threadId, canWrite = true }: { threadId: string; canWrite?: boolean }) {
  const [forThread, setForThread] = useState(threadId);
  const [nodes, setNodes] = useState<StoppableAssignment[]>([]);
  const [refusal, setRefusal] = useState<string | undefined>();
  const [loadError, setLoadError] = useState<string | undefined>();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [reload, setReload] = useState(0);
  const watch = useRef(0);
  const threadGen = useRef(0);
  const inflight = useRef(new Set<string>());
  if (forThread !== threadId) {
    setForThread(threadId);
    setNodes([]);
    setRefusal(undefined);
    setLoadError(undefined);
    setPending(new Set());
    inflight.current.clear();
    threadGen.current += 1;
    watch.current += 1;
  }

  useEffect(() => {
    const watchId = watch.current;
    const ac = new AbortController();
    let gone = false;
    const pull = async () => {
      let version = "";
      let since: number | undefined;
      while (!gone && watch.current === watchId) {
        const params = new URLSearchParams({ projection: "exchanges" });
        if (since !== undefined) params.set("since", String(since));
        if (version) {
          params.set("version", version);
          params.set("wait", String(JOB_WAIT_MS));
        }
        const query = params.toString();
        try {
          const view = await api<JobSnapshot>(`/api/threads/${threadId}/job${query ? `?${query}` : ""}`, { signal: ac.signal, background: true });
          if (gone || watch.current !== watchId) return;
          setNodes([...(view.nodes ?? []), ...(view.addressed ?? [])]);
          setLoadError(undefined);
          if (!view.version) return;
          version = view.version;
          if (typeof view.since === "number") since = view.since;
        } catch (error) {
          if (gone || ac.signal.aborted || watch.current !== watchId) return;
          setNodes([]);
          if (error instanceof ApiError && [401, 403, 404].includes(error.status)) return;
          setLoadError(problemText(error, "chat.stopWorkLoadFailed"));
          await pause(RETRY_MS, ac.signal);
        }
      }
    };
    void pull();
    return () => {
      gone = true;
      ac.abort();
    };
  }, [threadId, reload]);

  const stop = (id: string) => {
    const node = nodes.find((candidate) => candidate.id === id);
    if (!canWrite || node?.canStop !== true || inflight.current.has(id)) return;
    inflight.current.add(id);
    setPending(new Set(inflight.current));
    setRefusal(undefined);
    const gen = threadGen.current;
    watch.current += 1;
    const resume = () => {
      if (threadGen.current === gen) setReload((current) => current + 1);
    };
    const addressed = node.queueId && node.botId;
    const request = addressed
      ? api<StopResult>("/api/bots/" + encodeURIComponent(node.botId!) + "/queue/" + encodeURIComponent(node.queueId!), {
        method: "DELETE", body: JSON.stringify({ threadId: node.threadId }),
      })
      : api<StopResult>(assignmentStopPath(threadId, id), { method: "POST" });
    void request.then((body) => {
      if (threadGen.current !== gen) return;
      if (addressed || body.outcome === "stopped" || body.outcome === "already-ended") setNodes((current) => withoutStopped(current, id));
      else setRefusal(t("chat.stopWorkFailed"));
      resume();
    }).catch((error: unknown) => {
      if (threadGen.current !== gen) return;
      if (error instanceof ApiError && error.status === 404) {
        setNodes((current) => withoutStopped(current, id));
        setRefusal(undefined);
      } else setRefusal(problemText(error, "chat.stopWorkFailed"));
      resume();
    }).finally(() => {
      if (threadGen.current !== gen) return;
      inflight.current.delete(id);
      setPending(new Set(inflight.current));
    });
  };
  return <AssignmentStopList threadId={threadId} nodes={nodes.map((node) => ({ ...node, canStop: canWrite && node.canStop === true }))} notice={refusal ?? loadError} pending={pending} onStop={stop} />;
}
