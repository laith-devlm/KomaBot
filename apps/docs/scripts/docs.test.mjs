import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { escapeMarkdownLinkLabel, readableMarkdown } from '../lib/markdown.ts';
import { docsRoute, localeRegistry, publishedLocales, splitDocsRoute } from '../lib/locales.mjs';
import { contentIdentity, permitsPublication } from '../lib/publication.mjs';
import { createIndex, queryIndex } from '../lib/search-index.ts';
import { insertMultiple } from '@orama/orama';
import { docsBuildDecision } from './ignore-build.mjs';
import { delayFrameworkScripts } from './delay-scripts.mjs';
import { normalizePrefetchFiles } from './normalize-prefetch.mjs';
import { startPreview } from './preview-docs.mjs';
import { translationRecordIssues, validateContent } from './validate-content.mjs';
import { validateExport } from './validate-export.mjs';

test('public docs require an explicitly published translation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'komabot-docs-content-'));
  try {
    const content = join(root, 'content', 'docs');
    await mkdir(content, { recursive: true });
    await writeFile(join(content, 'index.mdx'), '---\ntitle: English\ndescription: Sample page\npublication: public\n---\nEnglish');
    await writeFile(join(content, 'index.ar.mdx'), '---\ntitle: Arabic\ndescription: Draft sample page\npublication: draft\n---\nDraft');
    await writeFile(join(content, 'meta.json'), JSON.stringify({ title: 'Sample', pages: ['index'] }));
    const errors = [];
    const { publicRoutes } = await validateContent(root, {
      report: (_path, issue) => errors.push(issue),
      warn: () => {},
    });
    assert.deepEqual([...publicRoutes.keys()], ['/docs']);
    assert.ok(errors.includes('published page requires an explicit public ar counterpart'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('localized URL keys, BCP 47 tags and publication are independent', () => {
  assert.equal(localeRegistry['pt-br'].tag, 'pt-BR');
  assert.equal(localeRegistry['zh-tw'].tag, 'zh-Hant');
  assert.deepEqual(contentIdentity('getting-started/index.pt-br.mdx'), { id: 'getting-started/index', locale: 'pt-br', extension: 'mdx' });
  assert.equal(contentIdentity('index.pt-BR.mdx'), null);
  assert.equal(contentIdentity('index.en.mdx'), null);
  assert.equal(contentIdentity('index.bad.mdx'), null);
  assert.equal(docsRoute('pt-br', 'getting-started/index'), '/pt-br/docs/getting-started');
  assert.deepEqual(splitDocsRoute('/pt-br/docs/getting-started'), { locale: 'pt-br', path: '/docs/getting-started' });
  assert.equal(splitDocsRoute('/en/docs'), null);
  assert.equal(permitsPublication('fr', 'index'), true);
  assert.equal(permitsPublication('ja', 'self-hosting/index'), true);
  assert.equal(localeRegistry.fr.fallbackSuffix, '(en anglais)');
  assert.equal(localeRegistry.ja.fallbackSuffix, '（英語）');
  assert.ok(publishedLocales.includes('ar'));
  assert.equal(publishedLocales.length, 17);
});

test('content validation walks MDX links and screenshot references', async () => {
  const root = await mkdtemp(join(tmpdir(), 'komabot-docs-mdx-'));
  try {
    const dir = join(root, 'content', 'docs');
    await mkdir(dir, { recursive: true });
    await mkdir(join(root, 'public'));
    await writeFile(join(root, 'content', 'translation-revisions.json'), '{}');
    await writeFile(join(root, 'content', 'screenshot-fallbacks.json'), '{}');
    const page = '---\ntitle: Test\ndescription: Sample page\npublication: public\n---\n';
    for (const [suffix, path] of [['', '/docs'], ['.ar', '/ar/docs']]) {
      await writeFile(join(dir, `index${suffix}.mdx`), `${page}[Broken](${path}/absent)\n\n<ProductScreenshot id="sample" alt="" />`);
      await writeFile(join(dir, `meta${suffix}.json`), '{"title":"Test","pages":["index"]}');
    }
    const errors = [];
    await validateContent(root, { report: (_file, issue) => errors.push(issue), warn: () => {} });
    assert.ok(errors.some((issue) => issue.includes('no published canonical page')));
    assert.ok(errors.some((issue) => issue.includes('requires literal localized alt text')));
    assert.ok(errors.some((issue) => issue.includes('missing manifest for 2 published')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('framework script delay keeps vendor tags and does not depend only on animation frames', () => {
  const html = '<head><link rel="preload" as="script" href="/_next/static/chunks/app.js"/><link rel="preload" as="script" href="/vendor/analytics.js"/><script src="/_next/static/chunks/app.js" async="" crossorigin="anonymous"></script><script src="/vendor/widget.js" async=""></script></head><body></body>';
  const next = delayFrameworkScripts(html);
  assert.equal(next.includes('/vendor/widget.js'), true);
  assert.equal(next.includes('href="/vendor/analytics.js"'), true);
  assert.equal(next.includes('src="/_next/static/chunks/app.js" async'), false);
  assert.equal(next.includes('crossorigin'), true);
  assert.equal(next.includes('setTimeout(start,8000)'), true);
  assert.equal(next.includes('document.hidden'), true);
  assert.equal(next.includes('document.head.appendChild'), true);
  assert.equal(next.includes('document.body.appendChild'), false);
  assert.equal(next.includes('requestAnimationFrame'), true);
  assert.equal(next.includes('pointerdown'), true);
  assert.equal(next.includes('keydown'), true);
  assert.equal(next.includes('focusin'), true);
});

test('a complete locale rejects a stale revision and protected-token drift', () => {
  const canonical = {
    sourceHash: 'source', identifiers: ['--data-dir'], explicitAnchors: ['change-app-language'],
    links: [{ href: 'https://github.com/laith-devlm/KomaBot/releases/latest' }],
  };
  const translation = {
    sourceHash: 'translation', identifiers: ['--data-dir'], explicitAnchors: ['change-app-language'],
    links: [{ href: 'https://github.com/laith-devlm/KomaBot/releases/latest' }],
  };
  const current = { source: 'source', translation: 'translation', reviewer: 'xAI Grok 4.7', provenance: 'self-review' };
  assert.deepEqual(translationRecordIssues({
    locale: 'fr', id: 'getting-started/configuration', canonical, translation, review: current, history: null, exception: null,
  }), []);
  assert.ok(translationRecordIssues({
    locale: 'fr', id: 'getting-started/configuration', canonical, translation, review: { ...current, translation: 'stale' }, history: null, exception: null,
  }).some((issue) => issue.includes('review record')));
  assert.ok(translationRecordIssues({
    locale: 'fr', id: 'getting-started/configuration', canonical, translation: { ...translation, identifiers: [] }, review: current, history: null, exception: null,
  }).some((issue) => issue.includes('inline code missing')));
  assert.ok(translationRecordIssues({
    locale: 'fr', id: 'index', canonical, translation, review: { ...current, provenance: 'independent', reviewer: 'Gemini 4 Neon High' }, history: null, exception: null,
  }).some((issue) => issue.includes('historical digest')));
  assert.deepEqual(translationRecordIssues({
    locale: 'fr', id: 'index', canonical, translation, review: { ...current, reviewer: 'Gemini Helium (High)' }, history: null, exception: null,
  }), []);
  const human = { ...current, reviewer: 'Example reviewer', provenance: 'human' };
  const humanHistory = { source: 'source', translation: 'translation', reviewer: 'Example reviewer', reviewType: 'human', evidence: 'fixture record' };
  assert.deepEqual(translationRecordIssues({ locale: 'fr', id: 'index', canonical, translation, review: human, history: humanHistory, exception: null }), []);
  assert.ok(translationRecordIssues({ locale: 'fr', id: 'index', canonical, translation, review: human, history: { ...humanHistory, evidence: '' }, exception: null }).some((issue) => issue.includes('human review')));
  assert.ok(translationRecordIssues({
    locale: 'fr', id: 'index', canonical, translation, review: { ...current, reviewer: 'Unknown Reviewer' }, history: null, exception: null,
  }).some((issue) => issue.includes('self-reviewer')));
});

test('pilot search retains terms, identifier punctuation and Japanese word boundaries', () => {
  assert.ok(createIndex('de').tokenizer.tokenize('Groß --data-dir').includes('gross'));
  assert.ok(createIndex('de').tokenizer.tokenize('Straße').includes('strasse'));
  assert.ok(createIndex('pt-br').tokenizer.tokenize('Configuração --data-dir').includes('configuracao'));
  assert.ok(createIndex('es').tokenizer.tokenize('instalación').includes('instalacion'));
  assert.ok(createIndex('fr').tokenizer.tokenize('Sécurité').includes('securite'));
  assert.ok(createIndex('pl').tokenizer.tokenize('połączenie').includes('polaczenie'));
  assert.ok(createIndex('vi').tokenizer.tokenize('Cài đặt').includes('cai'));
  assert.ok(createIndex('vi').tokenizer.tokenize('Vie\u0323\u0302t Nam').includes('viet'));
  const turkish = createIndex('tr').tokenizer.tokenize('İstanbul ISPARTA');
  assert.ok(turkish.includes('istanbul'));
  assert.ok(turkish.includes('ısparta'));
  assert.equal(turkish.includes('isparta'), false);
  const tokens = createIndex('ja').tokenizer.tokenize('アプリをインストール --data-dir');
  assert.ok(tokens.includes('インストール'));
  assert.ok(tokens.includes('--data-dir'));
  assert.ok(createIndex('zh').tokenizer.tokenize('安装 KomaBot').includes('安装'));
  assert.ok(createIndex('zh-tw').tokenizer.tokenize('安裝').includes('安裝'));
  assert.equal(createIndex('zh').tokenizer.tokenize('安裝').includes('安装'), false);
  assert.equal(createIndex('zh-tw').tokenizer.tokenize('安装').includes('安裝'), false);
  assert.ok(createIndex('ko').tokenizer.tokenize('설치 --data-dir').includes('--data-dir'));
  assert.ok(createIndex('hi').tokenizer.tokenize('स्थापना').includes('स्थापना'));
  assert.ok(createIndex('ru').tokenizer.tokenize('Установка').includes('установка'));
  assert.ok(createIndex('uk').tokenizer.tokenize('Встановлення').includes('встановлення'));
  assert.equal(createIndex('uk').tokenizer.tokenize('Встановлення').includes('установка'), false);
});

test('phrase ranking promotes exact heading matches for accented, NFD, and unaccented Vietnamese queries', async () => {
  const db = createIndex('vi');
  await insertMultiple(db, [
    {
      url: '/vi/docs/contributing/documentation',
      title: 'Tài liệu',
      titleKey: 'Tài liệu documentation',
      description: 'Hướng dẫn đọc tài liệu chính và mô tả.',
      headings: 'Chính sách tài liệu',
      body: 'Trang này giúp bạn đọc tài liệu chính và mô tả cấu trúc.',
    },
    {
      url: '/vi/docs/features/conversations',
      title: 'Cuộc trò chuyện và nhóm',
      titleKey: 'Cuộc trò chuyện và nhóm conversations',
      description: 'Quản lý trò chuyện.',
      headings: 'Giọng nói và đọc chính tả',
      body: 'Sử dụng fish-audio hoặc apple-speech để đọc chính tả.',
    },
  ]);
  for (const q of ['đọc chính tả', 'đọc chính tả'.normalize('NFD'), 'doc chinh ta']) {
    const results = await queryIndex(db, q);
    assert.equal(results[0]?.url, '/vi/docs/features/conversations', q);
  }
  assert.equal((await queryIndex(db, 'zzxqvjkwnn')).length, 0);
});

test('Markdown link labels escape backslashes as well as brackets', () => {
  assert.equal(escapeMarkdownLinkLabel(String.raw`Guide [Windows] C:\KomaBot\[data]`), String.raw`Guide \[Windows\] C:\\KomaBot\\\[data\]`);
  assert.equal(escapeMarkdownLinkLabel('دليل KomaBot'), 'دليل KomaBot');
});

test('static preview serves clean URLs, noindex, Markdown, redirects and 404s', async () => {
  const root = await mkdtemp(join(tmpdir(), 'komabot-docs-preview-'));
  try {
    await writeFile(join(root, '404.html'), 'Missing');
    await writeFile(join(root, 'docs.html'), 'Guide');
    await mkdir(join(root, 'llms.mdx'));
    await writeFile(join(root, 'llms.mdx', 'docs.md'), '# Guide');
    const { url, server } = await startPreview({ outDir: root });
    try {
      const check = async (path, status) => {
        const response = await fetch(url + path, { redirect: 'manual' });
        assert.equal(response.status, status, path);
        assert.equal(response.headers.get('X-Robots-Tag'), status === 307 || status === 308 ? null : 'noindex, nofollow');
        return response;
      };
      assert.equal((await check('/?src=smoke', 307)).headers.get('Location'), '/docs?src=smoke');
      assert.equal((await check('/docs/byo-vps', 308)).headers.get('Location'), '/docs/computers/byo-vps');
      assert.equal((await check('/ar/docs/byo-vps', 308)).headers.get('Location'), '/ar/docs/computers/byo-vps');
      assert.equal(await (await check('/docs', 200)).text(), 'Guide');
      assert.equal((await check('/docs/?src=smoke', 308)).headers.get('Location'), '/docs?src=smoke');
      assert.equal((await check('/docs.html?src=smoke', 308)).headers.get('Location'), '/docs?src=smoke');
      assert.equal((await check('/not-a-page/', 308)).headers.get('Location'), '/not-a-page');
      assert.equal((await check('/404.html', 308)).headers.get('Location'), '/404');
      const markdown = await check('/llms.mdx/docs.md', 200);
      assert.match(markdown.headers.get('Content-Type'), /^text\/markdown/);
      assert.equal(await markdown.text(), '# Guide');
      assert.equal(await (await check('/not-a-page', 404)).text(), 'Missing');
      await writeFile(join(root, 'added-later.txt'), 'Not in the preview catalog');
      assert.equal(await (await check('/added-later.txt', 404)).text(), 'Missing');
    } finally {
      server.close();
      await once(server, 'close');
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('static preview serves the client’s dotted segment URLs after export normalization', async () => {
  const root = await mkdtemp(join(tmpdir(), 'komabot-docs-prefetch-'));
  try {
    const group = 'docs/__next.!group';
    const segment = `${group}/docs/$oc$slug`;
    await mkdir(join(root, segment), { recursive: true });
    await writeFile(join(root, '404.html'), 'Missing');
    await writeFile(join(root, `${segment}/__PAGE__.txt`), 'Prefetched page');
    await writeFile(join(root, 'docs/__next._tree.txt'), 'Router tree');
    await normalizePrefetchFiles(root);
    await normalizePrefetchFiles(root);
    const { url, server } = await startPreview({ outDir: root });
    try {
      const page = await fetch(`${url}/${group}.docs.$oc$slug.__PAGE__.txt?_rsc=probe`);
      assert.equal(page.status, 200);
      assert.equal(await page.text(), 'Prefetched page');
      assert.equal(await (await fetch(`${url}/docs/__next._tree.txt`)).text(), 'Router tree');
    } finally {
      server.close();
      await once(server, 'close');
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ignored builds fall back to building when comparison data is unavailable', () => {
  assert.match(docsBuildDecision({ env: {} }), /^build/);
  assert.match(docsBuildDecision({ env: { DOCS_FORCE_BUILD: '1' } }), /explicitly requested/);
  assert.match(docsBuildDecision({ env: { VERCEL_GIT_PREVIOUS_SHA: 'invalid' } }), /unavailable/);
});


test('machine Markdown preserves fenced code and exposes component text', () => {
  const source = '<Accordions>\n  <Accordion title="Example">\n    Text with `code`.\n  </Accordion>\n</Accordions>\n\n<Tabs items="[\'A\']">\n  <Tab value="A">\n    ```bash\n    echo "<Tab value="literal">"\n    ```\n  </Tab>\n</Tabs>\n\n<ProductScreenshot id="x" alt="Useful alt" caption="Useful caption" />\n\n<ReleaseChangelog />';
  const result = readableMarkdown(source, 'Releases', 'https://example.com/releases');
  assert.match(result, /\*\*Example\*\*\n\nText with `code`\./);
  assert.ok(result.includes('```bash\necho "<Tab value="literal">"\n```'));
  assert.ok(result.includes('Useful alt\n\nUseful caption'));
  assert.ok(result.includes('[Releases](https://example.com/releases)'));
  assert.equal(result.includes('<ProductScreenshot'), false);
  assert.equal(readableMarkdown('<Callout type="warn">\n  Careful.\n</Callout>', 'Releases', 'https://example.com'), '\nCareful.\n');
});


test('export validation rejects broken Markdown references, changed fences and unlabelled language links', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-export-negative-'));
  try {
    await mkdir(join(root, 'out', 'llms.mdx', 'de'), { recursive: true });
    await mkdir(join(root, 'out', 'de'), { recursive: true });
    await writeFile(join(root, 'out', 'docs.html'), '<html lang="en" dir="ltr"><a href="/de/docs">Deutsch</a><a href="/llms.mdx/docs/missing.md">Missing</a></html>');
    await writeFile(join(root, 'out', 'de', 'docs.html'), '<html lang="de" dir="ltr"></html>');
    await writeFile(join(root, 'out', 'llms.mdx', 'docs.md'), '# English (/docs)\n\nLanguage: en\n\n[bad][ref]\n\n[missing asset](/assets/nope.png)\n\n[invalid relative](missing.png)\n\n[ref]: /docs/missing\n\n```sh\nwrong\n```\n');
    await writeFile(join(root, 'out', 'llms.mdx', 'de', 'docs.md'), '# Deutsch (/de/docs)\n\nLanguage: de\n');
    const pages = new Map([
      ['/docs', { id: 'index', locale: 'en', route: '/docs', data: { title: 'English' }, examples: [['sh', 'expected']] }],
      ['/de/docs', { id: 'index', locale: 'de', route: '/de/docs', data: { title: 'Deutsch' }, examples: [] }],
    ]);
    const errors = [];
    await validateExport(root, { publicRoutes: pages, captures: new Map() }, { report: (_file, message) => errors.push(message) });
    assert.ok(errors.some((error) => error.includes('broken rendered Markdown link')));
    assert.ok(errors.some((error) => error.includes('broken Markdown link')));
    assert.ok(errors.some((error) => error.includes('missing local Markdown target /assets/nope.png')));
    assert.ok(errors.some((error) => error.includes('broken Markdown link missing.png')));
    assert.ok(errors.some((error) => error.includes('fenced examples differ')));
    assert.ok(errors.some((error) => error.includes('cross-locale link lacks language tag')));
  } finally { await rm(root, { recursive: true, force: true }); }
});
