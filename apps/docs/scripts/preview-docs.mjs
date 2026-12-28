import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { files } from './docs-paths.mjs';

const docsRoot = new URL('../', import.meta.url);
const defaultOutDir = fileURLToPath(new URL('out/', docsRoot));
const host = '127.0.0.1';
const contentTypes = new Map(Object.entries({
  '.avif': 'image/avif', '.css': 'text/css', '.gif': 'image/gif', '.html': 'text/html',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.js': 'text/javascript',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.xml': 'application/xml',
}));

function safeRequestPath(requestTarget) {
  const queryAt = requestTarget.indexOf('?');
  const hasQuery = queryAt !== -1;
  const encoded = hasQuery ? requestTarget.slice(0, queryAt) : requestTarget;
  if (!encoded.startsWith('/') || encoded.startsWith('//') || /%2f|%5c/i.test(encoded)) return null;
  const path = decodeURIComponent(encoded);
  if (path.includes('\\') || [...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
      path.split('/').some((part) => part.startsWith('.'))) return null;
  if (process.platform === 'win32' && /[:*?"<>|]/.test(path)) return null;
  return { path, query: hasQuery ? requestTarget.slice(queryAt + 1) : null };
}

async function exportedFile(root, entry) {
  if (entry === undefined) return null;
  try {
    const file = await realpath(entry);
    const fromRoot = relative(root, file);
    if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) return null;
    const info = await stat(file);
    return info.isFile() ? { file, size: info.size } : null;
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    return null;
  }
}

function redirect(path, { cleanUrls, trailingSlash, redirects }) {
  const cleanPath = trailingSlash === false ? path.replace(/\/+$/, '') || '/' : path;
  const canonical = cleanUrls ? cleanPath.replace(/\.html$/, '') || '/' : cleanPath;
  if (canonical !== path) return { status: 308, destination: canonical.split('/').map(encodeURIComponent).join('/') };
  const rule = redirects.find(({ source }) => source === path);
  return rule && { status: rule.permanent ? 308 : 307, destination: rule.destination };
}

export async function startPreview({ outDir = defaultOutDir, port = 0 } = {}) {
  const root = await realpath(outDir);
  const exportEntries = new Map();
  for await (const name of files(root)) exportEntries.set(name, join(root, name));
  const lookup = (name) => exportedFile(root, exportEntries.get(name));
  const notFound = await lookup('404.html');
  if (!notFound) throw new Error(`${outDir} is not a Next static export (missing 404.html)`);
  const config = JSON.parse(await readFile(new URL('vercel.json', docsRoot), 'utf8'));

  async function serve(request, response) {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let target;
    try {
      target = safeRequestPath(request.url);
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
    }
    if (!target) {
      response.writeHead(400).end();
      return;
    }
    const rule = redirect(target.path, config);
    if (rule) {
      const location = target.query === null ? rule.destination : `${rule.destination}?${target.query}`;
      response.writeHead(rule.status, { Location: location }).end();
      return;
    }
    response.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const name = target.path.slice(1);
    let found = await lookup(name);
    if (!found && !extname(name)) {
      found = await lookup(`${name}.html`) ?? await lookup(`${name}/index.html`);
    }
    if (response.destroyed) return;
    const asset = found ?? notFound;
    const extension = extname(asset.file).toLowerCase();
    const type = target.path.startsWith('/llms.mdx/') && found ? 'text/markdown' : contentTypes.get(extension);
    const contentType = type && /^(?:text\/|application\/(?:json|xml))/.test(type) ? `${type}; charset=utf-8` : type;
    response.writeHead(found ? 200 : 404, { 'Content-Type': contentType ?? 'application/octet-stream', 'Content-Length': asset.size });
    if (request.method === 'HEAD') response.end();
    else await pipeline(createReadStream(asset.file), response);
  }

  const server = createServer((request, response) => {
    serve(request, response).catch((error) => {
      if (error.code === 'ERR_STREAM_PREMATURE_CLOSE' || error.code === 'ECONNRESET') return;
      console.error(error.message);
      if (response.headersSent) response.destroy();
      else response.writeHead(500).end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return { server, url: `http://${host}:${server.address().port}` };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { port: { type: 'string', default: '0' }, help: { type: 'boolean' } } });
    if (values.help) console.log('Usage: node scripts/preview-docs.mjs [--port 0–65535]');
    else {
      const port = Number(values.port);
      if (!/^\d+$/.test(values.port) || !Number.isInteger(port) || port > 65535) throw new Error('Invalid --port');
      const { url } = await startPreview({ port });
      console.log(`KomaBot docs static preview: ${url}/docs`);
    }
  } catch (error) {
    console.error(`Cannot preview KomaBot docs: ${error.message}. Build the docs first with pnpm docs:build.`);
    process.exitCode = 1;
  }
}
