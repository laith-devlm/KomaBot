import { load, search } from '@orama/orama';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'parse5';
import { docsPath, files, llmRoute, locales, localFile, localUrl, searchRoute, siteOrigin, walk } from './docs-paths.mjs';
import { createIndex, normalizeSearch } from '../lib/search-index.ts';
import { sha256 } from './validate-screenshots.mjs';

export async function validateExport(appDir, { publicRoutes, captures }, { report }) {
  const root = resolve(appDir, 'out');

  async function exported(route, file = route) {
    const asset = await localFile(root, file.slice(1));
    if (!asset) report(route, 'missing from static export');
    return asset;
  }

  const rendered = new Map();
  const alternatives = new Map([...publicRoutes.values()].map((page) => [page.route,
    Object.fromEntries([...publicRoutes.values()].filter((other) => other.id === page.id)
      .map((other) => [other.locale, `${siteOrigin}${other.route}`]))]));
  for (const [route, page] of publicRoutes) {
    const html = await exported(route, `${route}.html`);
    if (!html) continue;
    const info = { anchors: new Set(), links: [], alternate: new Map() };
    rendered.set(route, info);
    walk(parse(await readFile(html, 'utf8')), (node) => {
      if (!node.attrs) return;
      const attrs = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
      if (attrs.id) info.anchors.add(attrs.id);
      if (node.tagName === 'html' && (attrs.lang !== page.locale || attrs.dir !== (page.locale === 'ar' ? 'rtl' : 'ltr'))) {
        report(route, 'static HTML has the wrong lang or dir');
      }
      if (node.tagName === 'link' && attrs.rel === 'canonical') info.canonical = attrs.href;
      if (node.tagName === 'link' && attrs.rel === 'alternate' && attrs.hreflang) info.alternate.set(attrs.hreflang, attrs.href);
      if (node.tagName === 'meta' && attrs.name === 'robots') info.robots = attrs.content;
      if (node.tagName === 'meta' && attrs.property === 'og:image') info.image = attrs.content;
      if (node.tagName === 'a' && attrs.href) info.links.push(attrs.href);
    });
    if (info.canonical !== `${siteOrigin}${route}`) report(route, 'wrong canonical URL');
    const expected = alternatives.get(route);
    for (const [lang, url] of Object.entries({ ...expected, 'x-default': expected.en })) {
      if (info.alternate.get(lang) !== url) report(route, `wrong hreflang URL for ${lang}`);
    }
    if (!info.robots?.includes('noindex')) report(route, 'owner indexing gate is absent');
    if (info.image !== `${siteOrigin}/social/${page.locale}.png`) report(route, 'localized social metadata is absent');
    const markdown = await exported(llmRoute(route));
    if (markdown && !(await readFile(markdown, 'utf8')).startsWith(`# ${page.data.title} (${route})\n`)) {
      report(llmRoute(route), 'document title or locale does not match the published page');
    }
  }

  for (const [route, info] of rendered) {
    for (const href of info.links) {
      try {
        const link = localUrl(href, route);
        if (!link || !docsPath.test(link.pathname)) continue;
        const target = rendered.get(link.pathname);
        if (!target || (link.anchor && !target.anchors.has(link.anchor))) report(route, `broken rendered link ${href}`);
      } catch (error) {
        report(route, `${href}: ${error.message}`);
      }
    }
  }

  for await (const file of files(root)) {
    const route = `/${file}`;
    if (docsPath.test(route) && route.endsWith('.html') && !publicRoutes.has(route.slice(0, -5))) {
      report(route, 'unexpected documentation page in static export');
    }
    if (route.startsWith('/llms.mdx/') && !publicRoutes.has(route.slice('/llms.mdx'.length, -3))) {
      report(route, 'unexpected AI-readable page in static export');
    }
  }

  function checkSet(label, actual, expected) {
    if (actual.length !== expected.length || new Set(actual).size !== expected.length || expected.some((entry) => !actual.includes(entry))) {
      report(label, 'published routes do not match the export index');
    }
  }
  async function readExport(route) {
    const asset = await exported(route);
    return asset ? readFile(asset, 'utf8') : '';
  }
  const routes = [...publicRoutes.keys()];
  const sitemap = await readExport('/sitemap.xml');
  checkSet('/sitemap.xml', Array.from(sitemap.matchAll(/<loc>(.*?)<\/loc>/g), ([, loc]) => loc), routes.map((route) => `${siteOrigin}${route}`));
  const textIndex = await readExport('/llms.txt');
  checkSet('/llms.txt', Array.from(textIndex.matchAll(/\]\((https:\/\/docs\.komabot\.com\/llms\.mdx\/[^)]+)\)/g), ([, url]) => url),
    routes.map((route) => `${siteOrigin}${llmRoute(route)}`));
  const fullText = await readExport('/llms-full.txt');
  checkSet('/llms-full.txt', Array.from(fullText.matchAll(/^# .+ \((\/(?:ar\/)?docs[^\s)]*)\)$/gm), ([, url]) => url), routes);
  const robots = await readExport('/robots.txt');
  if (!robots.includes(`Sitemap: ${siteOrigin}/sitemap.xml`)) report('/robots.txt', 'canonical sitemap reference is missing');
  const fallback = await readExport('/404.html');
  const recoveryLinks = new Map();
  walk(parse(fallback), (node) => {
    if (node.tagName !== 'section') return;
    const attributes = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
    walk(node, (child) => {
      if (child.tagName === 'a') recoveryLinks.set(attributes.lang, {
        dir: attributes.dir, href: child.attrs.find(({ name }) => name === 'href')?.value,
      });
    });
  });
  for (const [locale, direction, href] of [['en', 'ltr', '/docs'], ['ar', 'rtl', '/ar/docs']]) {
    const link = recoveryLinks.get(locale);
    if (link?.dir !== direction || link?.href !== href) report('/404.html', `missing accessible ${locale} recovery link`);
  }

  for (const locale of locales) {
    await exported(`/social/${locale}.png`);
    const route = searchRoute(locale);
    try {
      const { urls, index } = JSON.parse(await readExport(route));
      const expected = [...publicRoutes.values()].filter((page) => locale === page.locale).map((page) => page.route);
      checkSet(route, urls, expected);
      const db = createIndex(locale);
      load(db, index);
      const indexed = Object.values(index.docs.docs).map(({ url }) => url);
      checkSet(route, indexed, expected);
      for (const [term, target] of locale === 'en'
        ? [['install', '/docs/getting-started/installation'], ['Docker Compose', '/docs/self-hosting/docker-compose']]
        : [['تَثْبِيت', '/ar/docs/getting-started/installation'], ['تشغيل Docker Compose', '/ar/docs/self-hosting/docker-compose']]) {
        const result = await search(db, { term: normalizeSearch(term), properties: ['titleKey', 'headings', 'body'], boost: { titleKey: 6, headings: 3, body: 1 }, threshold: 0 });
        if (!result.hits.some(({ document }) => document.url === target)) report(route, `missing expected result for "${term}"`);
      }
    } catch (error) {
      report(route, error.message);
    }
  }
  for (const [asset, hash] of captures) {
    const file = await exported(`/${asset}`);
    if (file && sha256(await readFile(file)) !== hash) report(asset, 'exported screenshot differs from its manifest');
  }
  await exported('/app-icon.svg');
}
