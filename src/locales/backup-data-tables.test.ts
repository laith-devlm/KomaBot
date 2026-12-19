import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { DATA_TABLES_EXCLUSION_NOTE } from "../../shared/workspace-backup";

const dir = fileURLToPath(new URL(".", import.meta.url));
const packs = readdirSync(dir).filter((name) => name.endsWith(".json") && name !== "source-hashes.json");

it("every language says Data tables stay here, and English matches the backup manifest", () => {
  expect(packs).toContain("en.json");
  for (const file of packs) {
    const catalog = JSON.parse(readFileSync(join(dir, file), "utf8")) as Record<string, string>;
    for (const key of ["backup.dataTables", "backup.safetyCopy"] as const) {
      expect(catalog[key], `${file} ${key}`).toEqual(expect.any(String));
      expect(catalog[key]?.trim(), `${file} ${key}`).not.toBe("");
      expect(catalog[key], `${file} ${key}`).not.toMatch(/DuckDB|\bworkspaces?\b/i);
    }
  }
  const english = JSON.parse(readFileSync(join(dir, "en.json"), "utf8")) as Record<string, string>;
  expect(english["backup.dataTables"]).toBe(DATA_TABLES_EXCLUSION_NOTE);
  expect(english["backup.safetyCopy"]).toBe("The safety backup keeps this installation's Data tables. Restoring does not bring Data tables.");
});
