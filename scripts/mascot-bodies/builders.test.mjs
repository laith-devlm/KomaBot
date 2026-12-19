import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { BODY_DEFS, BODY_IDS } from "./builders.ts";

const EXPECTED_IDS = [
  "cursor", "blob", "circle", "squircle", "capsule",
  "drop", "shield", "hexagon", "diamond", "star",
  "waddle", "droplet", "cloud", "bean", "onigiri", "peanut",
  "pebble", "tiltedSquare", "jelly", "gem", "gear", "heart",
];

describe("body builders", () => {
  it("produces the catalog in its persisted order, cursor first", () => {
    expect(BODY_IDS).toEqual(EXPECTED_IDS);
  });

  it("emits only absolute M, C and Z, which is all the iOS parser understands", () => {
    for (const body of BODY_DEFS) {
      const commands = body.d.match(/[A-Za-z]/g) ?? [];
      const unique = [...new Set(commands)].sort();
      expect(unique, `${body.id} uses unsupported commands`).toEqual(["C", "M", "Z"]);
    }
  });

  it("starts every outline with a move and closes it", () => {
    for (const body of BODY_DEFS) {
      expect(body.d.trimStart().startsWith("M"), body.id).toBe(true);
      expect(body.d.trimEnd().endsWith("Z"), body.id).toBe(true);
    }
  });

  it("gives every curve six numbers", () => {
    for (const body of BODY_DEFS) {
      for (const [, coordinates] of body.d.matchAll(/C([^MCZ]*)/g)) {
        const numbers = coordinates.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g) ?? [];
        expect(numbers.length, `${body.id} has an empty curve`).toBeGreaterThan(0);
        expect(numbers.length % 6, `${body.id} has a ragged curve`).toBe(0);
      }
    }
  });

  it("uses the approved SVG outline for the legacy cursor ID", () => {
    const artwork = readFileSync(new URL("../../src/assets/komabot-mascot.svg", import.meta.url), "utf8");
    const outline = artwork.match(/<path id="body"[^>]* d="([^"]+)"/)?.[1];
    expect(outline).toBeTruthy();
    expect(BODY_DEFS.find(body => body.id === "cursor").d).toBe(outline);
  });
});
