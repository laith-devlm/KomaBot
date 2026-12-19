import { expect, it } from "vitest";
import { addressingFromPicks, classifyAddress, parseAddressingIntent, type AddressableBot } from "./addressing-intent.ts";

const pika: AddressableBot = { id: "pika", name: "Pika" };
const nashmi: AddressableBot = { id: "nashmi", name: "Nashmi" };
const koma: AddressableBot = { id: "koma", name: "Koma" };
const peers = [koma, pika, nashmi];
const intent = (ids: string[]) => ({ version: 1 as const, recipients: ids });

it("parses version 1 and rejects a missing or malformed intent", () => {
  expect(parseAddressingIntent(undefined)).toBeUndefined();
  expect(parseAddressingIntent(null)).toBeNull();
  expect(parseAddressingIntent({ version: 1, recipients: [] })).toBeNull();
  expect(parseAddressingIntent({ version: 1, recipients: ["ok", "bad id"] })).toBeNull();
  expect(parseAddressingIntent({ version: 2, recipients: ["pika"] })).toBeNull();
  expect(parseAddressingIntent({ version: 1, recipients: ["pika", "pika", "nashmi"] })).toEqual(intent(["pika", "nashmi"]));
  expect(parseAddressingIntent({ version: 1, recipients: ["a", "b", "c", "d", "e", "f"] })).toBeNull();
  expect(addressingFromPicks(["pika"], "goal")).toBeUndefined();
  expect(addressingFromPicks([], "chat")).toBeUndefined();
  expect(addressingFromPicks(["pika", "pika", "nashmi", "3", "4", "5", "6"], "chat")).toEqual(intent(["pika", "nashmi", "3", "4", "5"]));
});

it("admits an Arabic suffix and a leading address, including several selected bots", () => {
  expect(classifyAddress("ما التعليمات التي وصلتك يا @Pika", intent(["pika"]), peers)).toEqual({ kind: "speak", recipients: ["pika"] });
  expect(classifyAddress("ما الجديد يا @Pika و @Nashmi", intent(["nashmi", "pika"]), peers)).toEqual({ kind: "speak", recipients: ["nashmi", "pika"] });
  expect(classifyAddress("@Pika, when is the release?", intent(["pika"]), peers)).toEqual({ kind: "speak", recipients: ["pika"] });
  expect(classifyAddress("@Pika @Nashmi, what changed?", intent(["pika", "nashmi"]), peers)).toEqual({ kind: "speak", recipients: ["pika", "nashmi"] });
  expect(classifyAddress("@Pika @Koma, when is it?", intent(["pika", "koma"]), peers)).toEqual({ kind: "speak", recipients: ["pika", "koma"] });
  expect(classifyAddress("@Pika @Koma, when is it?", intent(["pika"]), peers)).toEqual({ kind: "speak", recipients: ["pika"] });
});

it("keeps a real delegation and lets compare or review stay speech", () => {
  expect(classifyAddress("@Pika, compare the drafts", intent(["pika"]), peers)).toEqual({ kind: "speak", recipients: ["pika"] });
  expect(classifyAddress("@Pika, review the note", intent(["pika"]), peers)).toEqual({ kind: "speak", recipients: ["pika"] });
  expect(classifyAddress("قارن المسودتين يا @Pika", intent(["pika"]), peers)).toEqual({ kind: "speak", recipients: ["pika"] });
  expect(classifyAddress("راجع الملاحظة يا @Pika", intent(["pika"]), peers)).toEqual({ kind: "speak", recipients: ["pika"] });
  expect(classifyAddress("@Pika, verify the export yourself", intent(["pika"]), peers).kind).toBe("delegate");
  expect(classifyAddress("@Pika, coordinate the notes", intent(["pika"]), peers).kind).toBe("delegate");
  expect(classifyAddress("@Pika, synthesize the findings", intent(["pika"]), peers).kind).toBe("delegate");
  expect(classifyAddress("تحقق من التصدير يا @Pika", intent(["pika"]), peers).kind).toBe("delegate");
  expect(classifyAddress("يا @Pika، قارن المسودتين", intent(["pika"]), peers).kind).toBe("contextual");
  expect(classifyAddress("coordinate_bots(@Pika) please check", intent(["pika"]), peers).kind).toBe("contextual");
});

it("leaves delegation, context, quotes, code and handles undispatched", () => {
  expect(classifyAddress("@Pika, verify the export yourself", intent(["pika"]), peers).kind).toBe("delegate");
  expect(classifyAddress("Say what @Pika found yesterday", intent(["pika"]), peers)).toEqual({ kind: "contextual", recipients: [] });
  expect(classifyAddress("about @Pika", intent(["pika"]), peers).kind).toBe("contextual");
  expect(classifyAddress("@Pika", intent(["pika"]), peers).kind).toBe("contextual");
  expect(classifyAddress("يا @Pika، ما التعليمات", intent(["pika"]), peers).kind).toBe("contextual");
  expect(classifyAddress("See ```\n@Pika\n``` please", intent(["pika"]), peers).kind).toBe("contextual");
  expect(classifyAddress("Run `@Pika` now", intent(["pika"]), peers).kind).toBe("contextual");
  expect(classifyAddress('He said "يا @Pika" yesterday', intent(["pika"]), peers).kind).toBe("contextual");
  expect(classifyAddress("mail user@Pika about the export", intent(["pika"]), peers).kind).toBe("contextual");
  expect(classifyAddress("no intent", undefined, peers)).toEqual({ kind: "absent", recipients: [] });
});

it("gives one span to the first selected bot when two share a name", () => {
  const first = { id: "first", name: "Pika" };
  const second = { id: "second", name: "Pika" };
  expect(classifyAddress("@Pika, which one?", intent(["second", "first"]), [first, second])).toEqual({ kind: "speak", recipients: ["second"] });
});
