import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "@/state/api";
import { activeLocale, t } from "@/lib/i18n";
import { useShowThreads } from "@/lib/thread-preferences";
import {
  roomAssignmentCanOpen, roomAssignmentMark, roomAssignmentStatus, roomDelegatedRows, roomRequesterName, type RoomAssignment,
} from "@/lib/room-assignments";
import { openThread } from "@/state/thread-navigation";
import { useStore } from "@/state/store";

/** The job route holds a read for at most this long. */
const JOB_WAIT_MS = 25_000;
const RETRY_MS = 2_000;

interface JobSnapshot {
  nodes?: RoomAssignment[];
  version?: string;
  since?: number;
  state?: string;
}

interface RoomMessage {
  id: string;
  roomRequest?: { id: string; phase: string };
}

function problemText(error: unknown): string {
  return error instanceof ApiError && error.message ? error.message : t("room.assignment.loadFailed");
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

const LIVE_JOB = new Set(["running", "needs-input", "stalled"]);

function roomCue(messages: readonly RoomMessage[], active: boolean): string {
  let requests = 0;
  for (const message of messages) if (message.roomRequest) requests += 1;
  return `${active ? 1 : 0}:${messages.length}:${requests}:${messages.at(-1)?.id ?? ""}`;
}

export function RoomAssignmentList({ threadId, nodes, notice, canOpen, onOpen }: {
  threadId: string;
  nodes: readonly RoomAssignment[];
  notice?: string;
  canOpen?: (node: RoomAssignment) => boolean;
  onOpen: (node: RoomAssignment) => void;
}) {
  const rows = roomDelegatedRows(nodes);
  if (!rows.length && !notice) return null;
  return (
    <section data-room-assignments="" dir={activeLocale() === "ar" ? "rtl" : "auto"} aria-label={t("room.assignment.list")} className="mb-1 flex flex-col gap-1 ps-12 text-[13px] text-ink">
      {notice ? <p className="text-[12px] text-ink-secondary" role="status">{notice}</p> : null}
      {rows.map((node) => {
        const requester = roomRequesterName(node);
        const mark = roomAssignmentMark(node, rows);
        const status = roomAssignmentStatus(node.status);
        const task = node.task?.trim();
        const open = node.threadId !== threadId && (canOpen ? canOpen(node) : true);
        return (
          <div key={node.id} data-room-assignment={node.id} className="flex flex-col gap-0.5">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 break-words" dir="auto">
                {node.requesterKind ? t("room.assignment.asked", { requester, bot: node.botName }) : node.botName}
                {mark ? ` · ${mark}` : ""}
              </span>
              {status ? <span className="shrink-0 text-ink-secondary" data-room-assignment-status={node.id}>{status}</span> : null}
            </div>
            {task ? <p className="break-words" dir="auto" data-room-assignment-task={node.id}>{task}</p> : null}
            {node.question ? <p className="break-words text-[12px] text-ink-secondary" dir="auto" data-room-assignment-question={node.id}>{node.question}</p> : null}
            {node.result ? <p className="break-words text-[12px] text-ink-secondary" dir="auto" data-room-assignment-result={node.id}>{node.result}</p> : null}
            {open ? (
              <div className="flex flex-wrap gap-2">
                {open ? (
                  <button type="button" className="ui-pill" data-room-assignment-open={node.id} onClick={() => onOpen(node)}>
                    {t("room.assignment.open", { name: node.threadTitle?.trim() || node.botName })}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

/** Reads the thread's desktop room projection and lists each hand-off already in it. */
export function RoomAssignments({ threadId, messages, active = false }: { threadId: string; messages: readonly RoomMessage[]; active?: boolean }) {
  const { state, dispatch } = useStore();
  const threadsShown = useShowThreads();
  const [forThread, setForThread] = useState(threadId);
  const [nodes, setNodes] = useState<RoomAssignment[]>([]);
  const [loadError, setLoadError] = useState<string | undefined>();
  const watch = useRef(0);
  const cue = roomCue(messages, active);
  if (forThread !== threadId) {
    setForThread(threadId);
    setNodes([]);
    setLoadError(undefined);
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
        const params = new URLSearchParams({ projection: "desktop-room" });
        if (since !== undefined) params.set("since", String(since));
        if (version) {
          params.set("version", version);
          params.set("wait", String(JOB_WAIT_MS));
        }
        try {
          const view = await api<JobSnapshot>(`/api/threads/${threadId}/job?${params}`, { signal: ac.signal, background: true });
          if (gone || watch.current !== watchId) return;
          const next = roomDelegatedRows(view.nodes ?? []);
          setNodes((current) => current.length === 0 && next.length === 0 ? current : next);
          setLoadError((current) => current === undefined ? current : undefined);
          if (!view.version) return;
          version = view.version;
          if (typeof view.since === "number") since = view.since;
          if (!LIVE_JOB.has(view.state ?? "") && next.length === 0) return;
        } catch (error) {
          if (gone || ac.signal.aborted || watch.current !== watchId) return;
          if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404)) {
            setNodes([]);
            setLoadError(undefined);
            return;
          }
          setLoadError(problemText(error));
          await pause(RETRY_MS, ac.signal);
        }
      }
    };
    void pull();
    return () => {
      gone = true;
      ac.abort();
    };
  }, [threadId, cue]);

  const owners = [...state.bots, ...state.groups];
  return (
    <RoomAssignmentList
      threadId={threadId}
      nodes={nodes}
      notice={loadError}
      canOpen={(node) => roomAssignmentCanOpen(node, owners)}
      onOpen={(node) => openThread(dispatch, { botId: node.botId, threadId: node.threadId }, state, threadsShown)}
    />
  );
}
