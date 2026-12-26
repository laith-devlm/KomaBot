import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { escapeMarkdownLinkLabel } from '../lib/markdown.ts';
import { docsBuildDecision } from './ignore-build.mjs';
import { normalizePrefetchFiles } from './normalize-prefetch.mjs';
import { startPreview } from './preview-docs.mjs';
import { validateContent } from './validate-content.mjs';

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
        assert.equal(response.headers.get('X-Robots-Tag'), 'noindex, nofollow');
        return response;
      };
      assert.equal((await check('/?src=smoke', 307)).headers.get('Location'), '/docs?src=smoke');
      assert.equal((await check('/docs/byo-vps', 308)).headers.get('Location'), '/docs/computers/byo-vps');
      assert.equal((await check('/ar/docs/byo-vps', 308)).headers.get('Location'), '/ar/docs/computers/byo-vps');
      assert.equal(await (await check('/docs', 200)).text(), 'Guide');
      const trailingSlash = await check('/docs/?src=smoke', 200);
      assert.equal(trailingSlash.headers.get('Location'), null);
      assert.equal(await trailingSlash.text(), 'Guide');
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
