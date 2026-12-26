import { createProcessor } from '@mdx-js/mdx';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { remarkGfm, remarkHeading } from 'fumadocs-core/mdx-plugins';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { parseDocument } from 'yaml';
import { docsPath, docsRoute, files, locales, localFile, localUrl, nonempty, record, servicePaths, slugSegment, walk } from './docs-paths.mjs';
import { validateScreenshots } from './validate-screenshots.mjs';

const publication = new Set(['public', 'draft', 'gated']);
const processor = createProcessor({ remarkPlugins: [remarkGfm, remarkHeading] });
const fileName = /^([a-z0-9-]+)(\.ar)?\.(mdx|json)$/;

function reportSchema(label, schema, data, report, extra = []) {
  const result = schema.safeParse(data);
  if (!result.success) {
    for (const issue of result.error.issues) report(label, `${issue.path.join('.') || 'schema'}: ${issue.message}`);
  }
  for (const key of Object.keys(data)) {
    if (!Object.hasOwn(schema.shape, key) && !extra.includes(key)) report(label, `unknown field ${key}`);
  }
}

function analyzeBody(body, offset, file, report) {
  if (body.includes('\\.komabot')) report(file, 'use the literal .komabot path without an escape');
  const anchors = new Set();
  const links = [];
  const screenshots = [];
  const examples = [];
  const references = [];
  const definitions = new Map();
  const tree = processor.runSync(processor.parse(body));
  walk(tree, (node) => {
    const label = `${file}:${offset + (node.position?.start.line ?? 1)}`;
    const addAnchor = (id) => {
      if (!id) report(label, 'empty anchor');
      else if (anchors.has(id)) report(label, `duplicate anchor #${id}`);
      else anchors.add(id);
    };
    if (node.type === 'heading') addAnchor(node.data?.hProperties?.id);
    if (node.type === 'code') examples.push([node.lang, node.value.replace(/\r\n/g, '\n').trim()]);
    if (node.type === 'link' || node.type === 'image') links.push({ label, href: node.url, image: node.type === 'image' });
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    if (node.type === 'linkReference' || node.type === 'imageReference') {
      references.push({ label, identifier: node.identifier, image: node.type === 'imageReference' });
    }
    if (!node.type.startsWith('mdxJsx')) return;
    const props = node.attributes?.filter((attr) => attr.type === 'mdxJsxAttribute') ?? [];
    const get = (name) => props.find((attr) => attr.name === name)?.value;
    if (node.name === 'ProductScreenshot') {
      const id = get('id');
      if (typeof id !== 'string' || !slugSegment.test(id)) report(label, 'ProductScreenshot requires a literal kebab-case id');
      else screenshots.push({ id, label });
      if (!nonempty(get('alt'))) report(label, 'ProductScreenshot requires literal localized alt text');
    } else if (typeof get('id') === 'string') addAnchor(get('id'));
    for (const prop of props.filter(({ name }) => name === 'href' || name === 'src')) {
      if (typeof prop.value !== 'string') report(label, `${prop.name} must be a literal URL in docs content`);
      else links.push({ label, href: prop.value, image: prop.name === 'src' });
    }
  });
  for (const { label, identifier, image } of references) {
    if (definitions.has(identifier)) links.push({ label, image, href: definitions.get(identifier) });
  }
  return { anchors, links, screenshots, examples };
}

function parsePage(text, file, report) {
  const raw = text.replace(/^\uFEFF/, '');
  const match = /^---[\t ]*\r?\n([\s\S]*?)\r?\n---[\t ]*(?:\r?\n|$)/.exec(raw);
  if (!match) {
    report(file, 'missing YAML frontmatter');
    return null;
  }
  const yaml = parseDocument(match[1], { uniqueKeys: true });
  for (const problem of [...yaml.errors, ...yaml.warnings]) report(file, problem.message.split('\n')[0]);
  const data = yaml.errors.length === 0 ? yaml.toJS() : null;
  if (!record(data)) {
    report(file, 'frontmatter must be a YAML mapping');
    return null;
  }
  reportSchema(file, pageSchema, data, report, ['publication']);
  for (const field of ['title', 'description']) {
    if (!nonempty(data[field]) || /\r|\n/.test(data[field])) report(file, `${field} must be a nonempty single-line string`);
  }
  if (!publication.has(data.publication)) report(file, 'publication must be public, draft, or gated');
  const body = raw.slice(match[0].length);
  if (data.publication === 'public' && !body.trim()) report(file, 'public page body is empty');
  return { data, ...analyzeBody(body, match[0].split('\n').length - 1, file, report) };
}

function mapOfItems(items, key) {
  const result = new Map();
  for (const item of items) {
    const list = result.get(key(item)) ?? [];
    list.push(item);
    result.set(key(item), list);
  }
  return result;
}

function validateNavigation(metas, published, report) {
  const expected = new Map();
  for (const page of published) {
    const path = page.id.split('/');
    for (const [index, entry] of path.entries()) {
      const directory = path.slice(0, index).join('/');
      const key = `${page.locale}:${directory}`;
      const entries = expected.get(key) ?? new Set();
      if (entry !== 'index' || directory === '') entries.add(entry);
      expected.set(key, entries);
    }
  }
  for (const [key, entries] of expected) {
    const [locale, directory] = key.split(':');
    const label = [directory, locale === 'ar' ? 'meta.ar.json' : 'meta.json'].filter(Boolean).join('/');
    const meta = metas.get(key);
    if (!meta) {
      report(label, 'missing localized navigation metadata');
      continue;
    }
    if (!nonempty(meta.title)) report(label, 'navigation title is required');
    const used = new Set();
    const required = new Set(entries);
    if (typeof meta.pagesIndex === 'string') {
      const id = [directory, meta.pagesIndex].filter(Boolean).join('/');
      if (!published.some((page) => page.locale === locale && page.id === id)) report(label, `pagesIndex ${meta.pagesIndex} is not a published page`);
      else if (directory !== '') required.delete(meta.pagesIndex);
    }
    if (!Array.isArray(meta.pages)) {
      report(label, 'pages must explicitly order the published navigation items');
      continue;
    }
    for (const entry of meta.pages) {
      if (typeof entry === 'string' && /^---.*---$/.test(entry)) continue;
      if (directory !== '' && entry === 'index' && published.some((page) => page.locale === locale && page.id === `${directory}/index`)) {
        if (used.has(entry)) report(label, `duplicate navigation entry ${entry}`);
        used.add(entry);
        continue;
      }
      if (!entries.has(entry)) report(label, `unknown or unpublished navigation entry ${JSON.stringify(entry)}`);
      if (used.has(entry)) report(label, `duplicate navigation entry ${JSON.stringify(entry)}`);
      used.add(entry);
    }
    for (const entry of required) if (!used.has(entry)) report(label, `missing navigation entry ${entry}`);
    const other = metas.get(`ar:${directory}`);
    if (locale === 'en' && other) {
      const signature = (value) => JSON.stringify([value.pagesIndex ?? null, value.root ?? false, value.pages?.map((entry) =>
        typeof entry === 'string' && /^---.*---$/.test(entry) ? '---' : entry)]);
      if (Array.isArray(other.pages) && signature(meta) !== signature(other)) report(label, 'English and Arabic navigation order or folder index differs');
    }
  }
}

async function validateLinks(page, publicRoutes, publicDir, report) {
  for (const { href, image, label } of page.links) {
    try {
      const target = localUrl(href, page.route);
      if (!target) continue;
      const { pathname, anchor } = target;
      if (/\.mdx?$/i.test(pathname) && !pathname.startsWith('/llms.mdx/')) {
        report(label, `${href}: link to the canonical URL without a Markdown source extension`);
        continue;
      }
      if (docsPath.test(pathname)) {
        const other = publicRoutes.get(pathname);
        if (image) report(label, `${href}: expected an image asset, not a docs route`);
        else if (!other) report(label, `${href}: no published canonical page at ${pathname}`);
        else if (other.locale !== page.locale) report(label, `${href}: content links must stay in the ${page.locale} locale`);
        else if (anchor && !other.anchors.has(anchor)) report(label, `${href}: anchor #${anchor} is missing at ${pathname}`);
      } else if (!servicePaths.has(pathname) && !await localFile(publicDir, pathname.slice(1))) {
        report(label, `${href}: no local public asset or docs route at ${pathname}`);
      }
    } catch (error) {
      report(label, `${href}: ${error.message}`);
    }
  }
}

export async function validateContent(appDir, { report, warn }) {
  const contentDir = resolve(appDir, 'content/docs');
  const publicDir = resolve(appDir, 'public');
  const pages = [];
  const metas = new Map();
  for await (const file of files(contentDir)) {
    if (!/\.(md|mdx|json)$/i.test(file)) continue;
    const parts = file.split('/');
    const parsed = fileName.exec(parts.pop());
    if (!parsed || !parts.every((part) => slugSegment.test(part)) || !slugSegment.test(parsed[1])) {
      report(file, 'use kebab-case slug segments and .mdx/.ar.mdx or meta.json/meta.ar.json');
      continue;
    }
    const [, name, arabic, extension] = parsed;
    const locale = arabic ? 'ar' : 'en';
    const id = [...parts, name].join('/');
    try {
      const text = await readFile(resolve(contentDir, file), 'utf8');
      if (extension === 'json') {
        if (name !== 'meta') throw new Error('expected a navigation file named meta.json or meta.ar.json');
        const data = JSON.parse(text);
        if (!record(data)) throw new Error('navigation metadata must be a JSON object');
        reportSchema(file, metaSchema, data, report);
        metas.set(`${locale}:${parts.join('/')}`, data);
      } else {
        if (name === 'index' && parts.includes('index')) throw new Error('index is reserved for a directory landing page');
        const page = parsePage(text, file, report);
        if (page) pages.push({ ...page, file, locale, id, route: docsRoute(locale, id) });
      }
    } catch (error) {
      report(file, error.message);
    }
  }

  const published = pages.filter(({ data }) => data.publication === 'public');
  for (const [id, pair] of mapOfItems(pages, ({ id }) => id)) {
    if (pair.some(({ data }) => data.publication === 'public')) {
      for (const locale of locales) {
        if (!pair.some((page) => page.locale === locale && page.data.publication === 'public')) {
          report(id, `published page requires an explicit public ${locale} counterpart`);
        }
      }
      const [canonical, ...translations] = locales.map((locale) =>
        pair.find((page) => page.locale === locale && page.data.publication === 'public'));
      if (canonical) for (const translation of translations.filter(Boolean)) {
        if (JSON.stringify(canonical.examples) !== JSON.stringify(translation.examples)) {
          report(translation.file, 'fenced examples differ from the canonical English page');
        }
        if (canonical.screenshots.map(({ id }) => id).join() !== translation.screenshots.map(({ id }) => id).join()) {
          report(translation.file, 'screenshot references differ from the canonical English page');
        }
      }
    }
  }
  for (const [route, entries] of mapOfItems(pages, ({ route }) => route)) {
    if (entries.length > 1) report(route, `duplicate source routes: ${entries.map(({ file }) => file).join(', ')}`);
  }
  const publicRoutes = new Map(published.map((page) => [page.route, page]));
  for (const locale of locales) {
    const route = docsRoute(locale, 'index');
    if (!publicRoutes.has(route)) report(route, 'missing public locale landing page');
  }
  validateNavigation(metas, published, report);
  for (const page of published) await validateLinks(page, publicRoutes, publicDir, report);
  const captures = await validateScreenshots(published, publicDir, { report, warn });
  return { publicRoutes, captures };
}
