import { readdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

export const siteOrigin = 'https://docs.komabot.com';
export const locales = ['en', 'ar'];
export const slugSegment = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const docsPath = /^\/(?:ar\/)?docs(?:\/|$)/;
export const searchRoute = (locale) => `/api/search/${locale}.json`;
export const llmRoute = (route) => `/llms.mdx${route}.md`;
export const servicePaths = new Set([...locales.map(searchRoute), '/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt']);

export function docsRoute(locale, id) {
  const path = id === 'index' ? '' : `/${id.replace(/\/index$/, '')}`;
  return `${locale === 'ar' ? '/ar' : ''}/docs${path}`;
}

export async function* files(root, directory = '') {
  const entries = await readdir(join(root, directory), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const path = directory ? `${directory}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Unexpected symbolic link: ${join(root, path)}`);
    if (entry.isDirectory()) yield* files(root, path);
    if (entry.isFile()) yield path;
  }
}

function inside(root, file) {
  const part = relative(root, file);
  return part !== '..' && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

export async function localFile(root, name) {
  const path = resolve(root, name);
  if (!inside(root, path)) return null;
  try {
    const actual = await realpath(path);
    if (inside(await realpath(root), actual) && (await stat(actual)).isFile()) return actual;
    return null;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

export function localUrl(href, from) {
  if (!href || href.includes('\\') || [...href].some((char) => char.charCodeAt(0) <= 32)) {
    throw new Error('expected a nonempty URL without whitespace or backslashes');
  }
  const url = new URL(href, `${siteOrigin}${from}`);
  if (!['http:', 'https:', 'mailto:', 'tel:', 'komabot:'].includes(url.protocol)) throw new Error(`unexpected ${url.protocol} scheme`);
  if (url.hostname !== new URL(siteOrigin).hostname) return null;
  if (url.origin !== siteOrigin || url.username || url.password) throw new Error('use the canonical HTTPS docs origin');
  if (/%2f|%5c/i.test(url.pathname)) throw new Error('encoded path separator');
  return { pathname: decodeURIComponent(url.pathname), anchor: decodeURIComponent(url.hash.slice(1)), url };
}

export const nonempty = (value) => typeof value === 'string' && Boolean(value.trim());
export const record = (value) => value != null && typeof value === 'object' && !Array.isArray(value);

export function walk(node, visit) {
  visit(node);
  for (const child of node.children ?? node.childNodes ?? []) walk(child, visit);
}
