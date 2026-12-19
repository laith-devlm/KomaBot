import { describe, expect, it } from "vitest";

import { resolveRoomAddress, roomRouteKey, safeMentionIds, soleSteerBotId, type RoomAddressMember } from "./room-addressing.ts";

const lead = { id: "lead", name: "Lead" };
const pika = { id: "pika", name: "Pika" };
const nova = { id: "nova", name: "Nova" };
const novak = { id: "novak", name: "Novak" };
const scout = { id: "scout", name: "Scout" };
const quillA = { id: "quill-a", name: "Quill" };
const quillB = { id: "quill-b", name: "Quill" };
const members: RoomAddressMember[] = [lead, pika, nova, novak, scout, quillA, quillB];

describe("resolveRoomAddress", () => {
  it("keeps an unaddressed line on room policy", () => {
    expect(resolveRoomAddress("hello there", members)).toMatchObject({ kind: "policy", ids: [] });
    expect(resolveRoomAddress("Summarize what @Pika wrote", members)).toMatchObject({ kind: "policy", ids: [] });
  });

  it("reads a leading address, an Arabic prefix, and a trailing يا", () => {
    expect(resolveRoomAddress("@Pika look at this", members)).toMatchObject({ kind: "explicit", ids: ["pika"] });
    expect(resolveRoomAddress("يا @Pika، ما التعليمات", members)).toMatchObject({ kind: "explicit", ids: ["pika"] });
    expect(resolveRoomAddress("ما التعليمات التي وصلتك يا @Pika", members)).toMatchObject({ kind: "explicit", ids: ["pika"] });
    expect(resolveRoomAddress("@Pika، @Nova ما الأخبار", members).ids).toEqual(["pika", "nova"]);
    expect(resolveRoomAddress("@Pika and @Nova look", members).ids).toEqual(["pika", "nova"]);
    expect(resolveRoomAddress("@Pika و @Nova انظر", members).ids).toEqual(["pika", "nova"]);
  });

  it("prefers the longer name and requires request text", () => {
    expect(resolveRoomAddress("@Nova hello", members).ids).toEqual(["nova"]);
    expect(resolveRoomAddress("@Novak hello", members).ids).toEqual(["novak"]);
    expect(resolveRoomAddress("@Pika", members).kind).toBe("policy");
    expect(resolveRoomAddress("**@Pika**", members).kind).toBe("policy");
    expect(resolveRoomAddress("**@Pika** hello", members)).toMatchObject({ kind: "explicit", ids: ["pika"] });
    expect(resolveRoomAddress("(@Pika) hello", members).ids).toEqual(["pika"]);
    expect(resolveRoomAddress("【@Pika】 hello", members).ids).toEqual(["pika"]);
    expect(resolveRoomAddress("İ @Pika", members).kind).toBe("policy");
  });

  it("does not take a quoted, fenced, linked, or forwarded tag as an address", () => {
    expect(resolveRoomAddress("> @everyone\nwhat did they mean?", members).kind).toBe("policy");
    expect(resolveRoomAddress("```\n@everyone\n```\nhello", members).kind).toBe("policy");
    expect(resolveRoomAddress("~~~\n@Pika\n~~~\nhello", members).kind).toBe("policy");
    expect(resolveRoomAddress("see https://example.com/@Pika/hello please", members).kind).toBe("policy");
    expect(resolveRoomAddress("user@Pika /@Pika hello", members).kind).toBe("policy");
    expect(resolveRoomAddress("@Pika調査 hello", members).kind).toBe("policy");
    const forwarded = "---------- Forwarded message ---------\nFrom: @Pika\n\nplease review the notes";
    expect(resolveRoomAddress(forwarded, members).kind).toBe("policy");
  });

  it("gives a real @everyone cluster broadcast precedence and never treats @all as chat broadcast", () => {
    expect(resolveRoomAddress("@everyone hello", members).kind).toBe("broadcast");
    expect(resolveRoomAddress("**@EVERYONE** hello", members).kind).toBe("broadcast");
    expect(resolveRoomAddress("@everyone @Quill hello", members).kind).toBe("broadcast");
    expect(resolveRoomAddress("> @everyone hello", members).kind).toBe("policy");
    expect(resolveRoomAddress("İ @everyone", members).kind).toBe("policy");
    expect(resolveRoomAddress("@all hello", members).kind).toBe("policy");
    expect(resolveRoomAddress("@everyone調査 hello", members).kind).toBe("policy");
  });

  it("uses a pick only to resolve a name that the cluster actually tags", () => {
    expect(resolveRoomAddress("@Quill check this", members).kind).toBe("ambiguous");
    expect(resolveRoomAddress("@Quill check this", members, ["quill-b"])).toMatchObject({ kind: "explicit", ids: ["quill-b"] });
    expect(resolveRoomAddress("hello", members, ["pika"]).kind).toBe("policy");
    expect(resolveRoomAddress("Summarize what @Quill wrote", members, ["quill-a"]).kind).toBe("policy");
    expect(resolveRoomAddress("@Quill and @Scout take this", members)).toMatchObject({
      kind: "ambiguous",
      partialIds: ["scout"],
      ambiguousName: "Quill",
    });
  });

  it("does not fall through when the named member is hidden", () => {
    const hidden = { id: "pika", name: "Pika", hidden: true };
    expect(resolveRoomAddress("@Pika hello", [lead, hidden])).toMatchObject({
      kind: "explicit",
      ids: [],
      unavailableIds: ["pika"],
    });
    expect(resolveRoomAddress("@Lead @Pika hello", [lead, hidden])).toMatchObject({
      kind: "explicit",
      ids: ["lead"],
      unavailableIds: ["pika"],
    });
  });

  it("names hold targets from safe spans only", () => {
    expect(safeMentionIds("stop @Scout", members)).toEqual(["scout"]);
    expect(safeMentionIds("> stop @Scout\nwhat did they mean?", members)).toEqual([]);
    expect(safeMentionIds("@Quill stop", members)).toEqual([]);
    expect(safeMentionIds("@Quill stop", members, ["quill-a"])).toEqual(["quill-a"]);
  });
});

describe("room route equality", () => {
  it("treats the same id set as one target and a different duplicate as another", () => {
    const left = { kind: "explicit" as const, ids: ["quill-b", "pika"], pointedIds: [] };
    const right = { kind: "explicit" as const, ids: ["pika", "quill-b"], pointedIds: [] };
    expect(roomRouteKey(left)).toBe(roomRouteKey(right));
    expect(roomRouteKey({ kind: "explicit", ids: ["quill-a"], pointedIds: [] })).not.toBe(roomRouteKey({ kind: "explicit", ids: ["quill-b"], pointedIds: [] }));
    expect(soleSteerBotId({ version: 1, kind: "explicit", ids: ["pika"], partialIds: [], unavailableIds: [], pointedIds: [], policyKind: "member", policyBotId: "lead" })).toBe("pika");
    expect(soleSteerBotId({ version: 1, kind: "broadcast", ids: [], partialIds: [], unavailableIds: [], pointedIds: [], policyKind: "mentions" })).toBeNull();
    expect(soleSteerBotId(undefined)).toBeNull();
  });
});
