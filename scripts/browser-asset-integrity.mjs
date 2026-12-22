import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function verifyAssetBytes(bytes, asset) {
  if (bytes.length !== asset.bytes || sha256(bytes) !== asset.sha256) {
    throw new Error(`${asset.asset} failed pinned size/SHA-256 verification`);
  }
}

function inside(root, value) {
  const rel = relative(root, value);
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/** Preserve vendor symlinks, but never permit one to escape the bundle. */
export function bundleInventory(directory) {
  const root = realpathSync(directory);
  const result = [];
  function visit(parent, prefix = "") {
    for (const name of readdirSync(parent).sort()) {
      const path = prefix ? `${prefix}/${name}` : name;
      if (path === "manifest.json") continue;
      const file = join(parent, name);
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) {
        const target = readlinkSync(file);
        if (isAbsolute(target) || !inside(root, resolve(parent, target)) || !inside(root, realpathSync(file))) {
          throw new Error(`Browser resource symlink escapes its bundle: ${path}`);
        }
        result.push({ path, kind: "symlink", target });
      } else if (stat.isDirectory()) {
        result.push({ path, kind: "directory" });
        visit(file, path);
      } else if (stat.isFile()) {
        result.push({ path, kind: "file", bytes: stat.size, sha256: sha256(readFileSync(file)) });
      } else throw new Error(`Unsupported browser resource type: ${path}`);
    }
  }
  visit(root);
  return result;
}

export function verifyBundleInventory(directory, files) {
  if (!Array.isArray(files) || JSON.stringify(files) !== JSON.stringify(bundleInventory(directory))) throw new Error("Browser bundle inventory is incomplete or modified");
}

export async function releaseBytes(asset, cacheDirectory) {
  const cached = cacheDirectory && join(cacheDirectory, asset.asset);
  if (cached && existsSync(cached)) {
    try {
      const bytes = readFileSync(cached);
      verifyAssetBytes(bytes, asset);
      return bytes;
    } catch {
      rmSync(cached, { force: true });
    }
  }
  const response = await fetch(asset.url, { signal: AbortSignal.timeout(600_000), redirect: "follow" });
  if (!response.ok) throw new Error(`Could not download ${asset.asset}: HTTP ${response.status}`);
  const parts = [];
  let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > asset.bytes) throw new Error(`${asset.asset} exceeded its pinned size`);
    parts.push(part);
  }
  const bytes = Buffer.concat(parts);
  verifyAssetBytes(bytes, asset);
  if (cached) {
    mkdirSync(cacheDirectory, { recursive: true });
    const temporary = join(cacheDirectory, `.${asset.asset}.${process.pid}.tmp`);
    try {
      writeFileSync(temporary, bytes);
      renameSync(temporary, cached);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }
  return bytes;
}
