import { expect, it } from "vitest";
import { directlyAddressedTeammate } from "./direct-teammate.ts";

it("recognizes a leading address to one reachable teammate", () => {
  const scout = { id: "scout", name: "Engineering lead" };
  expect(directlyAddressedTeammate("@Engineering lead, when is the release?", [scout])).toBe(scout);
  expect(directlyAddressedTeammate("Say what @Engineering lead found", [scout])).toBeUndefined();
  expect(directlyAddressedTeammate("@Engineering lead, verify the result and combine the inputs", [scout])).toBeUndefined();
  expect(directlyAddressedTeammate("@Engineering lead, when is the release?", [scout, { id: "other", name: "Other" }])).toBeUndefined();
  expect(directlyAddressedTeammate("@Engineering lead, when is the release?", [])).toBeUndefined();
});

