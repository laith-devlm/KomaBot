import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { parse } from "yaml";

const [version, directory = "release"] = process.argv.slice(2);
assert.match(version ?? "", /^\d+\.\d+\.\d+$/);

const installer = `KomaBot-${version}-setup.exe`;
const fixedName = "KomaBot-setup.exe";
const blockmap = `${installer}.blockmap`;
const metadata = parse(await readFile(join(directory, "latest.yml"), "utf8"));
assert.equal(metadata.version, version);
assert.equal(metadata.path, installer);
assert.equal(metadata.files.length, 1);
const [file] = metadata.files;
assert.equal(file.url, installer);
assert.equal(file.size, (await stat(join(directory, installer))).size);
assert.ok(file.size > 0);
const map = JSON.parse(gunzipSync(await readFile(join(directory, blockmap))));
assert.equal(map.version, "2");
assert.equal(map.files.length, 1);
assert.equal(map.files[0].offset, 0);
assert.equal(map.files[0].sizes.reduce((total, size) => total + size, 0), file.size);

async function hash(name, algorithm, encoding) {
  const digest = createHash(algorithm);
  for await (const chunk of createReadStream(join(directory, name))) digest.update(chunk);
  return digest.digest(encoding);
}

const sha512 = await hash(installer, "sha512", "base64");
assert.equal(file.sha512, sha512);
assert.equal(metadata.sha512, sha512);
await copyFile(join(directory, installer), join(directory, fixedName));
assert.equal(await hash(fixedName, "sha512", "base64"), sha512);

console.log("Verified the Windows update metadata, blockmap, and byte-identical fixed-name installer.");
