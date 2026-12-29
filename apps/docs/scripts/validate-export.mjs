import { load } from '@orama/orama';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'parse5';
import { createProcessor } from '@mdx-js/mdx';
import { remarkGfm } from 'fumadocs-core/mdx-plugins';
import { docsRoute, isDocsPath, files, llmRoute, locales, localFile, localUrl, searchRoute, siteOrigin, walk } from './docs-paths.mjs';
import { defaultLocale, localeRegistry } from '../lib/locales.mjs';
import { createIndex, queryIndex } from '../lib/search-index.ts';
import { siteIcons } from '../lib/site-icons.ts';
import { missingQuery, searchCases } from './search-cases.mjs';
import { sha256 } from './validate-screenshots.mjs';

export async function validateExport(appDir, { publicRoutes, captures }, { report }) {
  const root = resolve(appDir, 'out');

  async function exported(route, file = route) {
    const asset = await localFile(root, file.slice(1));
    if (!asset) report(route, 'missing from static export');
    return asset;
  }

  const rendered = new Map();
  const markdownBodies = new Map();
  const alternatives = new Map();
  for (const { id, locale, route } of publicRoutes.values()) {
    const group = alternatives.get(id) ?? {};
    group[localeRegistry[locale].tag] = `${siteOrigin}${route}`;
    alternatives.set(id, group);
  }
  const expectedTags = (page) => {
    const group = alternatives.get(page.id);
    return { ...group, 'x-default': group[localeRegistry[defaultLocale].tag] };
  };
  for (const [route, page] of publicRoutes) {
    const html = await exported(route, `${route}.html`);
    if (!html) continue;
    const info = { anchors: new Set(), links: [], alternate: new Map() };
    const { tag, dir, status, ogLocale } = localeRegistry[page.locale];
    rendered.set(route, info);
    walk(parse(await readFile(html, 'utf8')), (node) => {
      if (!node.attrs) return;
      const attrs = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
      if (attrs.id) info.anchors.add(attrs.id);
      if (node.tagName === 'html' && (attrs.lang !== tag || attrs.dir !== dir)) {
        report(route, 'static HTML has the wrong lang or dir');
      }
      if (node.tagName === 'link' && attrs.rel === 'canonical') info.canonical = attrs.href;
      if (node.tagName === 'link' && attrs.rel === 'alternate' && attrs.hreflang) {
        if (info.alternate.has(attrs.hreflang)) report(route, `duplicate hreflang ${attrs.hreflang}`);
        info.alternate.set(attrs.hreflang, attrs.href);
      }
      if (node.tagName === 'meta' && attrs.name === 'robots') info.robots = attrs.content;
      if (node.tagName === 'meta' && attrs.property === 'og:image') info.image = attrs.content;
      if (node.tagName === 'meta' && attrs.property === 'og:locale') info.ogLocale = attrs.content;
      if (node.tagName === 'link' && attrs.rel === 'alternate' && attrs.type === 'text/markdown') info.markdown = attrs.href;
      if (node.tagName === 'script' && attrs.type === 'application/ld+json') {
        const data = node.childNodes?.map((child) => child.value ?? '').join('') ?? '';
        if (info.structured || data.includes('<')) report(route, 'duplicate or unsafe structured data');
        try { info.structured = JSON.parse(data); }
        catch { report(route, 'invalid structured data'); }
      }
      if (node.tagName === 'a' && attrs.href) info.links.push({ href: attrs.href, hreflang: attrs.hreflang, lang: attrs.lang });
    });
    if (info.canonical !== `${siteOrigin}${route}`) report(route, 'wrong canonical URL');
    if (info.markdown !== `${siteOrigin}${llmRoute(route)}`) report(route, 'missing Markdown alternate');
    const structured = info.structured;
    if (structured?.['@context'] !== 'https://schema.org' || structured['@type'] !== 'TechArticle' ||
        structured['@id'] !== `${siteOrigin}${route}#article` || structured.mainEntityOfPage !== `${siteOrigin}${route}` ||
        structured.headline !== page.data.title || structured.inLanguage !== tag) report(route, 'wrong structured article identity');
    const tags = expectedTags(page);
    for (const [lang, url] of Object.entries(tags)) {
      if (info.alternate.get(lang) !== url) report(route, `wrong hreflang URL for ${lang}`);
    }
    if (info.alternate.size !== Object.keys(tags).length) report(route, 'unexpected alternate languages');
    if (!['noindex', 'nofollow'].every((token) => info.robots?.split(/,\s*/).includes(token))) report(route, 'owner indexing gate is absent');
    const imageLocale = status === 'complete' ? page.locale : defaultLocale;
    if (info.ogLocale !== ogLocale || info.image !== `${siteOrigin}/social/${imageLocale}.png`) report(route, 'social metadata is incorrect');
    const markdown = await exported(llmRoute(route));
    if (markdown) {
      const text = await readFile(markdown, 'utf8');
      markdownBodies.set(route, text);
      if (!text.startsWith(`# ${page.data.title} (${route})\n\nLanguage: ${tag}\n`)) {
        report(llmRoute(route), 'document title or language does not match the published page');
      }
      let fence;
      for (const line of text.split('\n')) {
        const delimiter = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
        if (delimiter) {
          if (!fence) fence = delimiter;
          else if (delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = undefined;
          continue;
        }
        if (!fence && /^\s*<\/?(?:ProductScreenshot|Tabs|Tab|Accordions|Accordion|Callout|ReleaseChangelog)\b/.test(line)) {
          report(llmRoute(route), 'unrendered documentation component in Markdown');
        }
      }
    }
  }

  const markdownProcessor = createProcessor({ remarkPlugins: [remarkGfm] });
  for (const [route, page] of publicRoutes) {
    const text = markdownBodies.get(route);
    if (text === undefined) continue;
    try {
      const tree = markdownProcessor.parse(text);
      const definitions = new Map();
      const links = [];
      const examples = [];
      walk(tree, (node) => {
        if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
        if (node.type === 'link' || node.type === 'image') links.push({ url: node.url });
        if (node.type === 'linkReference' || node.type === 'imageReference') links.push({ reference: node.identifier });
        if (node.type === 'code') examples.push([node.lang, node.value.replace(/\r\n/g, '\n').trim()]);
      });
      if (JSON.stringify(examples) !== JSON.stringify(page.examples)) report(llmRoute(route), 'fenced examples differ from source');
      for (const link of links) {
        const href = link.url ?? definitions.get(link.reference);
        if (!href) { report(llmRoute(route), `unresolved Markdown reference ${link.reference}`); continue; }
        const target = localUrl(href, llmRoute(route));
        if (!target) continue;
        let path = target.pathname;
        if (path.startsWith('/llms.mdx/')) {
          if (!path.endsWith('.md')) { report(llmRoute(route), `broken Markdown link ${href}`); continue; }
          path = path.slice('/llms.mdx'.length, -3);
          if (!isDocsPath(path)) { report(llmRoute(route), `broken Markdown link ${href}`); continue; }
        }
        if (!isDocsPath(path)) {
          if (path !== '/' && !(await localFile(root, path.slice(1)))) report(llmRoute(route), `missing local Markdown target ${href}`);
          continue;
        }
        const targetInfo = rendered.get(path);
        if (!targetInfo || (target.anchor && !targetInfo.anchors.has(target.anchor))) report(llmRoute(route), `broken Markdown link ${href}`);
      }
    } catch (error) { report(llmRoute(route), `Markdown validation: ${error.message}`); }
  }

  for (const [route, info] of rendered) {
    for (const { href, hreflang, lang } of info.links) {
      try {
        const link = localUrl(href, route);
        if (!link) continue;
        if (link.pathname.startsWith('/llms.mdx/')) {
          const target = link.pathname.slice('/llms.mdx'.length, -3);
          if (!link.pathname.endsWith('.md') || !publicRoutes.has(target) || !markdownBodies.has(target)) report(route, `broken rendered Markdown link ${href}`);
          continue;
        }
        if (!isDocsPath(link.pathname)) continue;
        const targetPage = publicRoutes.get(link.pathname);
        if (targetPage && targetPage.locale !== publicRoutes.get(route).locale && hreflang !== localeRegistry[targetPage.locale].tag && lang !== localeRegistry[targetPage.locale].tag) report(route, `cross-locale link lacks language tag ${href}`);
        const target = rendered.get(link.pathname);
        if (!target || (link.anchor && !target.anchors.has(link.anchor))) report(route, `broken rendered link ${href}`);
      } catch (error) {
        report(route, `${href}: ${error.message}`);
      }
    }
  }

  for await (const file of files(root)) {
    const route = `/${file}`;
    if (route.endsWith('.html') && isDocsPath(route.slice(0, -5)) && !publicRoutes.has(route.slice(0, -5))) {
      report(route, 'unexpected documentation page in static export');
    }
    if (route.startsWith('/llms.mdx/') && !publicRoutes.has(route.slice('/llms.mdx'.length, -3))) {
      report(route, 'unexpected AI-readable page in static export');
    }
    if (route.startsWith('/api/search/') && !locales.some((locale) => route === searchRoute(locale))) {
      report(route, 'unexpected search index in static export');
    }
  }

  function checkSet(label, actual, expected) {
    const unique = new Set(actual);
    if (actual.length !== expected.length || unique.size !== actual.length || expected.some((entry) => !unique.has(entry))) {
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
  for (const [entry] of sitemap.matchAll(/<url>[\s\S]*?<\/url>/g)) {
    const location = /<loc>(.*?)<\/loc>/.exec(entry)?.[1];
    const page = location?.startsWith(siteOrigin) && publicRoutes.get(location.slice(siteOrigin.length));
    if (!page) continue;
    const expected = expectedTags(page);
    const actual = [];
    walk(parse(entry), (node) => {
      if (node.tagName !== 'xhtml:link') return;
      const attrs = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
      if (attrs.rel === 'alternate') actual.push(`${attrs.hreflang}:${attrs.href}`);
    });
    checkSet(`/sitemap.xml#${page.route}`, actual, Object.entries(expected).map(([tag, href]) => `${tag}:${href}`));
  }
  const textIndex = await readExport('/llms.txt');
  checkSet('/llms.txt', Array.from(textIndex.matchAll(/\]\((https:\/\/docs\.komabot\.com\/llms\.mdx\/[^)]+)\)/g), ([, url]) => url),
    routes.map((route) => `${siteOrigin}${llmRoute(route)}`));
  const fullText = await readExport('/llms-full.txt');
  for (const [route, body] of markdownBodies) {
    const first = fullText.indexOf(body);
    if (first < 0 || fullText.indexOf(body, first + 1) >= 0) report('/llms-full.txt', `document differs or repeats: ${route}`);
  }
  checkSet('/llms-full.txt', Array.from(fullText.matchAll(/^# .+ \((\/[^\s)]*)\)$/gm), ([, url]) => url).filter(isDocsPath), routes);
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
  const searchResults = [];
  for (const locale of locales) {
    const { tag, dir, status } = localeRegistry[locale];
    const link = recoveryLinks.get(tag);
    if (link?.dir !== dir || link?.href !== docsRoute(locale, 'index')) report('/404.html', `missing accessible ${locale} recovery link`);
    if (status === 'complete') await exported(`/social/${locale}.png`);
    const route = searchRoute(locale);
    try {
      const { urls, index } = JSON.parse(await readExport(route));
      const expected = [...publicRoutes.values()].filter((page) => locale === page.locale).map((page) => page.route);
      checkSet(route, urls, expected);
      const db = createIndex(locale);
      load(db, index);
      const indexed = Object.values(index.docs.docs).map(({ url }) => url);
      checkSet(route, indexed, expected);
      for (const [term, id] of searchCases[locale] ?? []) {
        const target = docsRoute(locale, id);
        const results = await queryIndex(db, term);
        const rank = results.findIndex(({ url }) => url === target) + 1;
        searchResults.push({ locale, term, target, rank });
        if (rank === 0 || rank > 3) report(route, `expected a top-three result for "${term}": ${target}`);
        if (results.some(({ url }) => !expected.includes(url))) report(route, `foreign-language result for "${term}"`);
      }
      const count = (await queryIndex(db, missingQuery)).length;
      searchResults.push({ locale, term: missingQuery, expectedEmpty: true, count });
      if (count) report(route, 'nonsense query should have no results');
    } catch (error) {
      report(route, error.message);
    }
  }
  for (const [asset, hash] of captures) {
    const file = await exported(`/${asset}`);
    if (file && sha256(await readFile(file)) !== hash) report(asset, 'exported screenshot differs from its manifest');
  }
  for (const { url } of [...siteIcons.icon, ...siteIcons.apple]) await exported(url);
  await exported('/team/idle.svg');
  return searchResults;
}
