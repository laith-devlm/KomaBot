import { ChevronRight, MessagesSquare } from "@/components/icons";
import { openThread, useStore, type Message } from "@/state/store";
import { useShowThreads } from "@/lib/thread-preferences";
import { t } from "@/lib/i18n";
import { activityText } from "@/lib/activity-text";
import { cn } from "@/lib/cn";
import { BotAvatar } from "./Avatar";
import type { StoreRef } from "@/state/store-ref-context";
import { openRoomThread } from "@/state/thread-navigation";
import type { MessageMenuItem } from "./MessageActions";
import { HandoffReply } from "./HandoffReply";

export function ThreadChip({ message }: { message: Message }) {
  const { state, dispatch } = useStore();
  const showThreads = useShowThreads();
  const ref = message.threadRef;
  const tool = message.tool;
  if (!ref) return null;
  const bot = state.bots.find((candidate) => candidate.id === ref.botId);
  const direct = message.sentDirectly;
  const label = !tool ? t("chat.openThread", { title: ref.title }) : !direct ? activityText(tool, tool.name)
    : direct.room ? t("chat.sentDirectlyNotInRoom", { name: direct.name, room: direct.room }) : t("chat.sentDirectly", { name: direct.name });
  return (
    <HandoffReply message={message}>
      <button
        type="button"
        data-thread-chip={ref.threadId}
        onClick={() => openThread(dispatch, ref, state, showThreads)}
        title={t("chat.openThread", { title: ref.title })}
        className={cn("ui-pill", tool?.ok === false && "text-danger")}
      >
        {bot ? <BotAvatar bot={bot} state="happy" size={16} animated={false} /> : <MessagesSquare size={13} aria-hidden="true" />}
        <span className="max-w-[480px] truncate">{label}</span>
        <ChevronRight size={13} />
      </button>
    </HandoffReply>
  );
}

export function conversationAction(message: Message, currentThreadId: string, open: (message: Message) => void): MessageMenuItem | undefined {
  const { threadRef, comm } = message;
  if (message.kind !== "text" || (!threadRef && !comm) || (threadRef?.threadId ?? comm?.threadId) === currentThreadId) return undefined;
  return {
    key: "open-conversation",
    icon: <MessagesSquare />,
    label: threadRef ? t("chat.openThread", { title: threadRef.title }) : t("room.openBot", { name: comm!.withName }),
    onSelect: () => open(message),
  };
}

export function openMessageConversation(store: StoreRef, { threadRef, comm }: Message, showThreads: boolean) {
  const state = store.state();
  if (threadRef) openThread(store.dispatch, threadRef, state, showThreads);
  else if (comm) openRoomThread(store.dispatch, comm, state.groups);
}
