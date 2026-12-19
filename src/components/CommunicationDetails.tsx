import type { ReactNode } from "react";
import { ActivityRun } from "./ActivityRun";
import { ChatMarkdown } from "./ChatMarkdown";
import { t } from "@/lib/i18n";
import type { Message } from "@/state/store";

export function CommunicationDetails({ messages, focusedId, activity, children }: {
  messages: Message[];
  focusedId?: string | null;
  children?: ReactNode;
  activity(message: Message): ReactNode;
}) {
  if (!messages.length) return null;
  return <ActivityRun messages={messages} label={t("chat.run.showSteps")} forceOpen={messages.some((row) => row.id === focusedId)}>
    {messages.map((row) => <div key={row.id} data-mid={row.id}>
      {row.kind === "activity" ? activity(row) : row.text && <ChatMarkdown text={row.text} />}
    </div>)}
    {children}
  </ActivityRun>;
}
