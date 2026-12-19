import type { ReactNode } from "react";

import type { ReplyBlock } from "@/lib/formatted-reply";

export function ReplyBlocks({ blocks, citation, render }: {
  blocks: readonly ReplyBlock[];
  citation: { messageId: string; ownerType: "bot" | "group"; ownerId: string; threadId: string };
  render: (text: string) => ReactNode;
}) {
  return (
    <div
      data-reply-blocks
      className="flex w-full flex-col gap-3"
      data-citation-source={citation.messageId}
      data-citation-owner-type={citation.ownerType}
      data-citation-owner={citation.ownerId}
      data-citation-thread={citation.threadId}
    >
      {blocks.map((block, index) => block.kind === "table"
        ? <div key={index} data-reply-table className="min-w-0">{render(block.text)}</div>
        : <div key={index} className="max-w-[var(--chat-prose-max)]">{render(block.text)}</div>)}
    </div>
  );
}
