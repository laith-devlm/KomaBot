import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import en from "./en.json";

const LOCALES_DIR = dirname(fileURLToPath(import.meta.url));
const STOP_ASSIGNMENT_KEYS = [
  "chat.stopWork",
  "chat.stopWorkFailed",
  "chat.stopWorkLoadFailed",
  "chat.stopQueued",
  "chat.stopWorking",
  "chat.stopWaiting",
] as const;

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).sort();
}

describe("Stop Assignment translations", () => {
  it("includes each key in every locale and preserves its placeholders", () => {
    const localeFiles = readdirSync(LOCALES_DIR).filter(
      (file) => file.endsWith(".json") && file !== "en.json" && file !== "source-hashes.json",
    );

    for (const file of localeFiles) {
      const catalog = JSON.parse(readFileSync(join(LOCALES_DIR, file), "utf8")) as Record<string, unknown>;
      for (const key of STOP_ASSIGNMENT_KEYS) {
        const translation = catalog[key];
        expect(typeof translation, `${file}: ${key}`).toBe("string");
        if (typeof translation !== "string") throw new Error(`${file}: ${key} is not a string`);
        expect(placeholders(translation), `${file}: ${key} placeholders`).toEqual(placeholders(en[key]));
      }
    }
  });
});
