import { expect, it, vi } from "vitest";
import type { Message } from "../store.ts";
import { projectDirectReplies } from "./direct-reply.ts";

const answer: Message = {
  id: "canonical", role: "bot", kind: "text", at: 8, text: "The helper answer",
  turnTerminal: true, turnSucceeded: true,
};
const receipt: Message = {
  id: "receipt", role: "bot", kind: "text", at: 9,
  directReply: { sourceThreadId: "source", threadId: "helper", messageId: answer.id },
  roomRequest: { id: "assignment", phase: "result" },
  from: { botId: "helper-bot", name: "Helper", color: "blue" },
};

it("projects the same stored helper answer into history and live frames after authorization", () => {
  const read = vi.fn(() => answer);
  const body = { bots: [{ messages: [receipt] }], message: receipt };
  const projected = projectDirectReplies(body, () => true, read) as typeof body;
  expect(projected.message).toMatchObject({ id: receipt.id, text: answer.text, from: receipt.from });
  expect(projected.message).not.toHaveProperty("directReply");
  expect(projected.bots[0]?.messages).toEqual([projected.message]);
  expect(read).toHaveBeenCalledWith("helper", "canonical");
  expect(receipt).not.toHaveProperty("text");
});

it("withholds the answer on either access denial, deletion, or mismatched authorship", () => {
  for (const denied of ["source", "helper"]) {
    const read = vi.fn(() => answer);
    const deniedReply = projectDirectReplies({ message: receipt }, (id) => id !== denied, read) as { message: Message };
    expect(deniedReply.message.textCode).toBe("chat.exchangeUnavailable");
    expect(deniedReply.message).not.toHaveProperty("from");
    expect(read).not.toHaveBeenCalled();
  }
  for (const invalid of [null, { ...answer, from: { ...receipt.from!, botId: "another" } }, { ...answer, turnSucceeded: false }]) {
    const result = projectDirectReplies({ message: receipt }, () => true, () => invalid) as { message: Message };
    expect(result.message.textCode).toBe("chat.exchangeUnavailable");
  }
});

it("projects an addressed answer without a room receipt and fills a canonical user line", () => {
  const answer: Message = { ...receipt, id: "spoken", at: 4, text: "Pika's own words", from: undefined, directReply: undefined, roomRequest: undefined, turnTerminal: true, turnSucceeded: true };
  const projection: Message = {
    id: "shown", role: "bot", kind: "text", at: 5, addressedSpeech: true, addressOperationId: "op", requestMessageId: "origin",
    directReply: { sourceThreadId: "source", threadId: "helper", messageId: answer.id },
    from: { botId: "helper-bot", name: "Helper", color: "blue" },
  };
  const shown = projectDirectReplies({ message: projection }, () => true, (thread) => thread === "source" ? { id: "origin", role: "user", kind: "text", at: 2 } : answer) as { message: Message };
  expect(shown.message).toMatchObject({ text: answer.text, from: projection.from });
  expect(shown.message).not.toHaveProperty("directReply");
  expect(shown.message).not.toHaveProperty("addressOperationId");
  const pointer: Message = { id: "ptr", role: "user", kind: "text", at: 3, canonicalUser: { threadId: "source", messageId: "origin", homeThreadId: "helper" } };
  const origin: Message = { id: "origin", role: "user", kind: "text", at: 2, text: "ما التعليمات التي وصلتك يا @Pika" };
  const filled = projectDirectReplies({ message: pointer }, () => true, () => origin) as { message: Message };
  expect(filled.message.text).toBe(origin.text);
  expect(filled.message).not.toHaveProperty("canonicalUser");
  const hidden = projectDirectReplies({ message: pointer }, () => false, () => origin) as { message: Message };
  expect(hidden.message.textCode).toBe("chat.exchangeUnavailable");
  expect(hidden.message).not.toHaveProperty("canonicalUser");
});

it("keeps a legacy direct reply behind its room result and shows an addressed line exactly", () => {
  const legacy = { ...receipt, roomRequest: undefined };
  const withheld = projectDirectReplies({ message: legacy }, () => true, () => answer) as { message: Message };
  expect(withheld.message.textCode).toBe("chat.exchangeUnavailable");
  expect(withheld.message).not.toHaveProperty("from");
  const source: Message = {
    id: "origin", role: "user", kind: "text", at: 2, text: "ما التعليمات التي وصلتك يا @Pika", replyToId: "earlier",
    attachments: [
      { kind: "image", path: "/api/attachments/note.png", mime: "image/png" },
      { kind: "audio", path: "/api/attachments/note.mp3", mime: "audio/mpeg", text: "voice words" },
    ],
  };
  const pointer: Message = { id: "ptr", role: "user", kind: "text", at: 3, canonicalUser: { threadId: "source", messageId: "origin", homeThreadId: "helper", replyToId: "earlier" } };
  const filled = projectDirectReplies({ message: pointer }, () => true, () => source) as { message: Message };
  expect(filled.message.text).toBe(source.text);
  expect(filled.message.attachments).toEqual(source.attachments);
  expect(filled.message.text).not.toContain("quoted excerpt");
  expect(filled.message.text).not.toContain("Current message:");
  expect(filled.message).not.toHaveProperty("replyToId");
  expect(filled.message).not.toHaveProperty("canonicalUser");
});

it("passes previously persisted direct text through unchanged", () => {
  const legacy = { ...receipt, directReply: undefined, text: "Earlier reply" };
  const frame = { message: legacy };
  expect(projectDirectReplies(frame, () => true, () => null)).toBe(frame);
});

it("refuses a malformed or chained reference without reading a second target", () => {
  const next = { ...answer, directReply: { sourceThreadId: "helper", threadId: "source", messageId: receipt.id } };
  const read = vi.fn(() => next);
  const projected = projectDirectReplies({ message: receipt }, () => true, read) as { message: Message };
  expect(projected.message).toMatchObject({ textCode: "chat.exchangeUnavailable" });
  expect(read).toHaveBeenCalledExactlyOnceWith("helper", answer.id);
  const self = { ...receipt, directReply: { ...receipt.directReply!, messageId: receipt.id } };
  const invalid = projectDirectReplies({ message: self }, () => true, read) as { message: Message };
  expect(invalid.message).not.toHaveProperty("directReply");
  expect(read).toHaveBeenCalledTimes(1);
});
