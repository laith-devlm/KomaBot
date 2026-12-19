// Fixed elements ignore the rail's padding on <html>. A card or toast pinned at inline start must clear the rail.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = fileURLToPath(new URL("..", import.meta.url));

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* sources(path);
    else if (name.endsWith(".tsx") && !/\.test\./.test(name)) yield path;
  }
}

const pinnedStart = (classes: string) => /(^|\s)fixed(\s|$)/.test(classes)
  && /(^|\s)((left|start)-(\d|\[)|inset-x-\d)/.test(classes) && !/(^|\s)left-1\/2(\s|$)/.test(classes);

describe("fixed elements and the desktop rail", () => {
  it("make room for the rail when they are pinned to the start edge", () => {
    const offending: string[] = [];
    for (const path of sources(SRC)) {
      for (const [, classes] of readFileSync(path, "utf8").matchAll(/"([^"\n]*\bfixed\b[^"\n]*)"/g)) {
        if (pinnedStart(classes) && !classes.includes("--rail-beside")) offending.push(`${relative(SRC, path)}: ${classes.slice(0, 80)}`);
      }
    }
    expect(offending).toEqual([]);
  });
});
