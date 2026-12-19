import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./TeamLibraryPanel.tsx", import.meta.url), "utf8");

describe("TeamLibraryPanel", () => {
  it("prepares registry receipts and confirms using the server review source", () => {
    expect(source).toContain('JSON.stringify({ source: "registry", slug: entry.slug })');
    expect(source).not.toContain('/api/team-library/teams/');
    expect(source).toContain('addTemplate(pending.receipt, dispatch, pending.serverPreview.sourceKind)');
  });

  it("requests the catalog when the panel mounts, independently of the selected tab", () => {
    expect(source).toMatch(/useEffect\(\(\) => \{\s*void loadCatalog\(\);\s*\}, \[loadCatalog\]\)/);
  });

  it("dims the app behind Templates without a full-window backdrop blur", () => {
    // Without a GPU (software rendering) a full-window blur is redrawn on every frame, so the page lags while it is open.
    const overlay = source.match(/className="(fixed inset-0 [^"]*)"/)?.[1];
    expect(overlay).toContain("bg-black/55");
    expect(source).not.toMatch(/backdrop-blur|backdrop-filter|backdropFilter/);
  });
});
