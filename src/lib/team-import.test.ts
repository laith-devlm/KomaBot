import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { previewFromServerReview, teamImportPreview, type ServerImportReviewPreview } from "./team-import";
import { addTemplate } from "./template-add";
import { takeImportName } from "../../shared/import-name";
import { NEWER_PACKAGE_MESSAGE } from "../../shared/package-format";
import { en } from "@/locales";
import { api } from "@/state/store";

vi.mock("@/state/store", () => ({ api: vi.fn() }));

const fixture = (name: string) =>
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "shared", "package-fixtures", name), "utf8"));

describe("team import preview", () => {
  it("retries registry confirmation with the same receipt and idempotency key", async () => {
    const receipt = { receiptId: "review-1", planDigest: "digest-1", expiresAt: 123 };
    const dispatch = vi.fn();
    const request = vi.mocked(api);
    request.mockRejectedValueOnce(new Error("Response lost")).mockResolvedValueOnce({ bots: [] });

    await expect(addTemplate(receipt, dispatch, "registry")).rejects.toThrow("Response lost");
    await expect(addTemplate(receipt, dispatch, "registry")).resolves.toEqual({ bots: [] });
    const payload = { receiptId: "review-1", planDigest: "digest-1", idempotencyKey: "review-1" };
    expect(request.mock.calls).toEqual([
      ["/api/teams/import/confirm", { method: "POST", body: JSON.stringify(payload) }],
      ["/api/teams/import/confirm", { method: "POST", body: JSON.stringify(payload) }],
    ]);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("binds a registry review to its server receipt and preserves its effects", () => {
    const review: ServerImportReviewPreview = {
      receiptId: "receipt", planDigest: "digest", expiresAt: 123, sourceKind: "registry", format: "komabot.package",
      provenance: { trust: "file", assurance: "unsigned-registry-verified", sourceLabel: "Community registry" },
      destination: { mode: "add", cwd: null, room: null, visibility: "workspace-default" },
      scopeDefaults: { protectedImport: "package", approvalDefault: "ask", routinesEnabledAfterInstall: false, trustAuthority: "untrusted-remote" },
      contents: { name: "Team", chiefOfStaff: "Ada", author: { name: "Author" }, license: "MIT", warnings: [],
        bots: [{ key: "ada", name: "Ada", title: "Lead", description: "Helps", skills: ["research"], playbooks: [], starterMemoryCount: 0 }],
        skills: [{ name: "research", description: "", instructions: "Inspect", source: "package", warnings: [] }],
        rooms: [{ key: "room", name: "Room", members: ["ada"], responder: "ada" }],
        routines: [{ key: "daily", name: "Daily", agent: "ada", runOn: "koma", scheduleSummary: "Daily", prompt: "Check", enabledAfterInstall: false }],
        playbooks: [], presets: [], connections: [], requirements: [], requirementCapabilities: ["web"] },
      requiredEffects: ["create bot"], withheldEffects: [],
    };
    expect(previewFromServerReview(review)).toMatchObject({ receipt: { receiptId: "receipt", planDigest: "digest", expiresAt: 123 }, serverPreview: review, chiefOfStaff: "Ada", rooms: 1, routines: 1, skills: ["research"] });
  });
  it("previews numbered copies using the same name allocator as the importer", () => {
    const taken = new Set(["scout", "scout 2", "archived"]);
    expect(takeImportName("SCOUT", taken)).toBe("SCOUT 3");
    expect(takeImportName("Scout", taken)).toBe("Scout 4");
    expect(takeImportName("Archived", taken)).toBe("Archived 2");
    const long = "a".repeat(100);
    taken.add(long);
    expect(takeImportName(long, taken)).toBe(`${"a".repeat(98)} 2`);
  });
  it("previews portable backups and validates their references before confirmation", () => {
    const backup = {
      format: "komabot.backup", version: 1, name: "Saved team", exportedAt: 0,
      bots: [{ key: "bot", name: "Scout", title: "Research", description: "", color: "cyan", chiefOfStaff: false,
        hidden: true, playbooks: [], activeTask: "thread", tasks: [{ key: "thread", title: "Chat", createdAt: 0,
          activeLeafId: "message", messages: [{ id: "message", parentId: null, role: "user", text: "Hello", at: 0 }] }] }],
      groups: [], routines: [],
    };
    expect(teamImportPreview(backup)).toMatchObject({ kind: "backup", name: "Saved team", rooms: 0, conversations: 1, archivedBots: 1, members: [{ name: "Scout", title: "Research" }] });
    expect(() => teamImportPreview({ ...backup, version: 999 })).toThrow("Invalid backup");
    backup.bots[0].activeTask = "unknown";
    expect(() => teamImportPreview(backup)).toThrow("unknown active task");
  });

  it.each([1, 2])("previews version %s team files", (version) => {
    const preview = teamImportPreview({
      format: "komabot.team",
      version,
      team: {
        name: " Engineering ",
        description: " Ships software ",
        members: [{ name: " Ada ", title: " Tech Lead " }],
        ...(version === 1
          ? { room: { name: "Engineering", bulletin: "", defaultResponder: { kind: "everyone" } } }
          : {}),
      },
    });

    expect(preview).toMatchObject({
      name: "Engineering",
      description: "Ships software",
      members: [{ name: "Ada", title: "Tech Lead" }],
    });
  });

  it("rejects unsupported and empty files", () => {
    expect(() => teamImportPreview({ format: "komabot.team", version: 3, team: {} })).toThrow("not supported");
    expect(() =>
      teamImportPreview({ format: "komabot.team", version: 2, team: { name: "Empty", members: [] } }),
    ).toThrow("no members");
  });

  it("previews the complete package setup before installation", () => {
    const preview = teamImportPreview({
      format: "komabot.package",
      version: 1,
      package: {
        name: "Lead Desk",
        summary: "Find qualified conversations.",
        agents: [
          { key: "scout", name: "Scout", title: "Researcher" },
          { key: "writer", name: "Writer", title: "Outreach" },
        ],
        chiefOfStaff: "scout",
        rooms: [{}],
        playbooks: [{}, {}],
        routines: [{}],
        skills: { version: 1, entries: [{ name: "source-check" }, { name: "review-draft" }] },
        requirements: {
          apps: [
            { label: "Reddit" },
            { label: "Google Sheets", optional: true },
          ],
        },
      },
    });

    expect(preview).toMatchObject({
      kind: "package",
      name: "Lead Desk",
      chiefOfStaff: "Scout",
      rooms: 1,
      playbooks: 2,
      routines: 1,
      skills: ["source-check", "review-draft"],
      apps: [
        { label: "Reddit", optional: false },
        { label: "Google Sheets", optional: true },
      ],
    });
  });

  it("previews a portable Markdown playbook", () => {
    const preview = teamImportPreview(`---
komabot: 1
name: Lead Desk
summary: Find qualified conversations.
agents:
  - key: scout
    name: Scout
    title: Researcher
chiefOfStaff: scout
rooms: []
playbooks: []
routines: []
requirements:
  apps:
    - label: Reddit
---

# Lead Desk

## Activation

Create the team.`);

    expect(preview).toMatchObject({
      kind: "package",
      name: "Lead Desk",
      chiefOfStaff: "Scout",
      apps: [{ label: "Reddit", optional: false }],
    });
  });

  it("previews every part of a shared team (package v2) with the importer's own parser", () => {
    const preview = teamImportPreview(fixture("full-team.v2.json"));
    expect(preview).toMatchObject({
      kind: "package",
      version: 2,
      name: "Sales desk",
      teamName: "Sales desk",
      chiefOfStaff: "Morgan",
      brief: expect.stringContaining("49 per seat"),
      members: [{ name: "Morgan", title: "Sales lead" }, { name: "Scout", title: "Prospect researcher" }, { name: "Quill", title: "Outreach writer" }],
      rooms: 1,
      playbooks: 1,
      routines: 2,
      skills: ["pricing-policy", "research-brief"],
      offeredSkills: ["objection-handling"],
      connections: [{ label: "CRM", url: "https://mcp.example.com/crm", values: 1 }],
      notes: 2,
      presets: ["Support agent"],
      apps: [{ label: "HubSpot", optional: false }],
    });
    expect(preview.pictures?.[0]).toMatch(/^data:image\/png;base64,iVBOR/);
    expect(preview.pictures?.slice(1)).toEqual([null, null]);
  });

  it("previews a preset file (skills and presets, no team) as preset bots for New bot", () => {
    expect(teamImportPreview(fixture("library-only.v2.json"))).toMatchObject({
      kind: "package", version: 2, library: true, name: "Sales skills", members: [], rooms: 0, routines: 0, skills: [],
      presets: ["Support agent"], offeredSkills: ["follow-up"],
    });
  });

  it("shows the newer-file message from the catalog, word for word", () => {
    expect(en["teamImport.newer"]).toBe(NEWER_PACKAGE_MESSAGE);
  });

  it("names the problem in a shared team before anything is added", () => {
    expect(() => teamImportPreview(fixture("newer.v3.json"))).toThrow(NEWER_PACKAGE_MESSAGE);
    const skillsOnly = fixture("library-only.v2.json");
    delete skillsOnly.package.presets;
    expect(() => teamImportPreview(skillsOnly)).toThrow("This file has no bots or preset bots to add.");
    const broken = fixture("full-team.v2.json");
    broken.package.rooms[0].members.push("ghost");
    expect(() => teamImportPreview(broken)).toThrow("Room desk references unknown agent: ghost");
  });
});
