import { constants } from 'node:fs';
import { copyFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { files } from './docs-paths.mjs';

export async function normalizePrefetchFiles(root) {
  // Next.js 16.5.3 exports nested segment files on Windows, but its static client requests dotted names.
  for await (const path of files(root)) {
    const match = /^((?:[^/]+\/)*__next\.[^/]+)\/(.+\.txt)$/.exec(path);
    if (!match) continue;
    const [, prefix, segment] = match;
    const source = join(root, path);
    await copyFile(source, join(root, `${prefix}.${segment.replaceAll('/', '.')}`), constants.COPYFILE_EXCL);
    await unlink(source);
  }
}

if (import.meta.main) await normalizePrefetchFiles(fileURLToPath(new URL('../out/', import.meta.url)));
