import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("../../", import.meta.url);
const EVENT = /\b(?:track|capture)\(\s*["'`]([a-z][a-z0-9_]*)["'`]/g;

function sentEvents(): string[] {
  const src = new URL("src/", ROOT);
  const files = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter((file) => file.isFile() && /\.(ts|tsx)$/.test(file.name) && !file.name.includes(".test."));
  const events = new Set<string>();
  for (const file of files) {
    for (const match of readFileSync(join(file.parentPath, file.name), "utf8").matchAll(EVENT)) events.add(match[1]!);
  }
  return [...events].sort();
}

/** The event names in the first column of the "## Events" table; one row may name several. */
function eventRows(docs: string): string[] {
  const start = docs.indexOf("\n## Events\n");
  const end = docs.indexOf("\n## ", start + 1);
  return docs.slice(start, end === -1 ? undefined : end).split("\n")
    .filter((line) => line.startsWith("| `"))
    .flatMap((line) => [...line.split("|")[1]!.matchAll(/`([^`]+)`/g)].map((match) => match[1]!));
}

const siteDoc = new URL("apps/docs/content/docs/security/analytics.mdx", ROOT);

it("finds the app's explicit product events even without the documentation site", () => {
  expect(sentEvents()).toEqual(expect.arrayContaining(["app_opened", "app_snapshot", "api_key_saved", "message_sent", "onboarding_cloud"]));
});

describe.skipIf(!existsSync(new URL("apps/docs/package.json", ROOT)))("analytics documentation", () => {
  it("has an Events row for every event the app sends, and for no other", () => {
    const rows = eventRows(readFileSync(siteDoc, "utf8").replace(/\r\n/g, "\n"));
    expect(rows.filter((event) => !event.startsWith("$")).sort()).toEqual(sentEvents());
    expect(rows.filter((event) => event.startsWith("$")), "PostHog's own events the app causes").toEqual([]);
  });
});
