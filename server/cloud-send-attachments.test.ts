import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

process.env.KOMABOT_ATTACHMENTS_MAX_BYTES = String(8 * 1024);
const { ATTACHMENTS_DIR, CLOUD_HOME_ATTACHMENTS_MAX_BYTES, DEFAULT_ATTACHMENTS_MAX_BYTES, attachmentStorageUsage, attachmentsMaxBytes, deleteAttachment, saveNamedAttachment } = await import("./attachments.ts");
delete process.env.KOMABOT_ATTACHMENTS_MAX_BYTES;

const partials = () => existsSync(ATTACHMENTS_DIR) ? readdirSync(ATTACHMENTS_DIR).filter((name) => name.endsWith(".partial")) : [];
async function* chunks(...parts: Buffer[]) { for (const part of parts) yield part; }

describe("the attachment store a move fills", () => {
  it("is larger on a person's own Cloud, unless the server says otherwise", () => {
    expect(attachmentsMaxBytes({})).toBe(DEFAULT_ATTACHMENTS_MAX_BYTES);
    expect(attachmentsMaxBytes({ KOMABOT_CLOUD_ROLE: "home" })).toBe(CLOUD_HOME_ATTACHMENTS_MAX_BYTES);
    expect(CLOUD_HOME_ATTACHMENTS_MAX_BYTES).toBeGreaterThan(DEFAULT_ATTACHMENTS_MAX_BYTES);
    expect(attachmentsMaxBytes({ KOMABOT_CLOUD_ROLE: "home", KOMABOT_ATTACHMENTS_MAX_BYTES: "1000" })).toBe(1000);
  });

  it("keeps an arriving attachment under its own name, once, counted against the store's limit, never leaving a partial file", async () => {
    expect(await saveNamedAttachment("a1.png", chunks(Buffer.alloc(1024, 1)), 1024)).toEqual({ stored: true });
    expect(await saveNamedAttachment("a1.png", chunks(Buffer.alloc(1024, 2)), 1024), "one already here is the same upload").toEqual({ stored: false });
    expect(readFileSync(join(ATTACHMENTS_DIR, "a1.png"))).toEqual(Buffer.alloc(1024, 1));
    await expect(saveNamedAttachment("big.png", chunks(Buffer.alloc(16 * 1024)), 16 * 1024)).rejects.toMatchObject({ status: 507 });
    await expect(saveNamedAttachment("streamed.png", chunks(Buffer.alloc(4 * 1024), Buffer.alloc(6 * 1024)))).rejects.toMatchObject({ status: 507 });
    expect(existsSync(join(ATTACHMENTS_DIR, "big.png")) || existsSync(join(ATTACHMENTS_DIR, "streamed.png"))).toBe(false);
    expect(partials()).toEqual([]);
  });

  it("drains a committed retry at capacity and preserves stream failure and removal", async () => {
    const name = "retry.png";
    const path = join(ATTACHMENTS_DIR, name);
    const { usedBytes, maxBytes } = attachmentStorageUsage();
    const data = Buffer.alloc(maxBytes - usedBytes, 3);
    try {
      expect(await saveNamedAttachment(name, chunks(data), data.length)).toEqual({ stored: true });
      expect(await saveNamedAttachment(name, chunks(data), data.length)).toEqual({ stored: false });
      expect(attachmentStorageUsage().usedBytes).toBe(maxBytes);
      expect(readFileSync(path)).toEqual(data);
      await expect(saveNamedAttachment("at-capacity-new.png", chunks(Buffer.alloc(1)), 1)).rejects.toMatchObject({ status: 507 });

      async function* interrupted() {
        yield data;
        throw new Error("retry interrupted");
      }
      await expect(saveNamedAttachment(name, interrupted())).rejects.toThrow("retry interrupted");

      async function* removed() {
        yield data;
        deleteAttachment(path);
      }
      await expect(saveNamedAttachment(name, removed())).rejects.toMatchObject({ status: 409 });
      expect(partials()).toEqual([]);
    } finally {
      if (existsSync(path)) deleteAttachment(path);
    }
  });

  it("writes under the partial name the store's cleanup knows, and removes it when the upload breaks", async () => {
    let seen: string[] = [];
    async function* breaking() {
      yield Buffer.alloc(512);
      seen = partials();
      throw new Error("connection reset");
    }
    await expect(saveNamedAttachment("broken.png", breaking())).rejects.toThrow("connection reset");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/^\.komabot-upload-[0-9a-f-]+-[0-9a-f-]+\.partial$/iu);
    expect(partials()).toEqual([]);
    expect(existsSync(join(ATTACHMENTS_DIR, "broken.png"))).toBe(false);
  });
});
