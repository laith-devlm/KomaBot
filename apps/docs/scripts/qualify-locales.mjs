import assert from 'node:assert/strict';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { docsRoute, localeRegistry, publishedLocales, splitDocsRoute } from '../lib/locales.mjs';
import { missingQuery, searchCases } from './search-cases.mjs';
import { startPreview } from './preview-docs.mjs';

const [playwrightPath, axePath, evidencePath, mode = 'all'] = process.argv.slice(2);
assert.ok(playwrightPath && axePath && evidencePath, 'Usage: node scripts/qualify-locales.mjs PLAYWRIGHT_ENTRY AXE_SCRIPT EVIDENCE_DIR [all|rapid|chromium|firefox|webkit]');
assert.ok(['all', 'rapid', 'chromium', 'firefox', 'webkit'].includes(mode), `Unknown qualification mode: ${mode}`);
const engines = await import(pathToFileURL(resolve(playwrightPath)).href);
const axe = await readFile(resolve(axePath), 'utf8');
const evidence = resolve(evidencePath);
await mkdir(evidence, { recursive: true });
const { url, server } = await startPreview();
const rows = [];
const installation = 'getting-started/installation';
const deploymentSource = await readFile(new URL('../content/docs/self-hosting/deploy-vps.mdx', import.meta.url), 'utf8');
const longCommand = /^```bash\r?\n([\s\S]+?)\r?\n```/m.exec(deploymentSource)?.[1].replace(/\r\n/g, '\n');
assert.ok(longCommand);
const browserEngines = mode === 'all' ? ['chromium', 'firefox', 'webkit'] : [mode === 'rapid' ? 'chromium' : mode];
const open = (locator) => locator.waitFor({ state: 'visible' });
const hide = (locator) => locator.waitFor({ state: 'hidden' });

async function qualify(browser, name, locale, theme, width) {
  const { tag, dir, status } = localeRegistry[locale];
  const row = { name, locale, theme, width, axe: {}, requests: [], errors: [] };
  rows.push(row);
  const context = await browser.newContext({ locale: tag, colorScheme: theme, viewport: { width, height: 844 },
    hasTouch: width < 600, reducedMotion: 'reduce', ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) });
  try {
    await context.route('**/*', (route) => new URL(route.request().url()).origin === url ? route.continue() : route.abort());
    await context.addInitScript((skin) => localStorage.setItem('komabot-docs-theme', skin), theme);
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    page.on('pageerror', (error) => row.errors.push(error.message));
    page.on('response', (response) => {
      if (response.status() >= 400 && !response.url().endsWith('/qualification-not-found')) row.errors.push(`${response.status()} ${response.url()}`);
    });
    page.on('request', (request) => row.requests.push(new URL(request.url()).pathname));
    const visit = async (id) => {
      const response = await page.goto(url + docsRoute(locale, id), { waitUntil: 'networkidle' });
      assert.equal(response?.status(), 200);
      assert.equal(response.headers()['x-robots-tag'], 'noindex, nofollow');
      assert.equal(await page.locator('html').getAttribute('lang'), tag);
      assert.equal(await page.locator('html').getAttribute('dir'), dir);
      await page.waitForFunction((skin) => document.documentElement.classList.contains(skin), theme);
      await fit();
    };
    async function fit() {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), 'page overflows horizontally');
    }
    async function audit(state) {
      if (name !== 'chromium' || width === 320) return;
      if (!await page.evaluate(() => Boolean(window.axe))) await page.addScriptTag({ content: axe });
      row.axe[state] = await page.evaluate(async () => (await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.map(({ id, nodes }) => ({ id, targets: nodes.map((node) => node.target) })));
    }
    const fixture = (selector) => page.locator(selector);
    await visit(installation);
    assert.ok(!row.requests.some((path) => path.startsWith('/api/search/')), 'search fetched on initial load');
    if (locale === 'ja') {
      const font = await fixture('html').evaluate((element) => getComputedStyle(element).fontFamily);
      assert.match(font, /Yu Gothic|Hiragino Sans/);
      assert.doesNotMatch(font, /^Geist/);
      assert.equal(await fixture('.docs-prose').evaluate((element) => getComputedStyle(element).lineBreak), 'strict');
    }
    if (name === 'chromium' && width === 390 && theme === 'dark') {
      const session = await context.newCDPSession(page);
      await session.send('DOM.enable');
      await session.send('CSS.enable');
      const root = await session.send('DOM.getDocument');
      const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.root.nodeId, selector: '.docs-prose p' });
      const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId });
      const families = [...new Set(fonts.map((font) => font.familyName))];
      row.platformFonts = families;
      const expected = {
        ja: /Yu Gothic|YuGothic|Hiragino|Noto Sans CJK JP|Noto Sans JP/,
        zh: /YaHei|PingFang SC|Noto Sans CJK SC|Noto Sans SC|Source Han Sans/,
        'zh-tw': /JhengHei|PingFang TC|Noto Sans CJK TC|Noto Sans TC|MingLiU|微軟正黑體/,
        ko: /Malgun|Apple SD Gothic|Noto Sans CJK KR|Noto Sans KR/,
        hi: /Nirmala|Kohinoor|Noto Sans Devanagari/,
        ar: /IBM Plex Sans Arabic|Segoe UI|Tahoma|Arial/,
      }[locale];
      if (expected) assert.match(families.join(' | '), expected, `platform fonts for ${locale}: ${families.join(', ')}`);
      assert.ok(families.length > 0, 'no platform font painted the first paragraph');
      await session.detach();
    }
    await audit('installation');
    const table = fixture('.docs-table').first();
    const dims = await table.evaluate((element) => [element.clientWidth, element.scrollWidth]);
    assert.ok(dims[1] <= dims[0] + 1, `installation table overflows: ${dims.join('/')}`);
    const code = fixture('.docs-code').first();
    const region = code.getByRole('region');
    assert.equal(await region.evaluate((element) => getComputedStyle(element).direction), 'ltr');
    if (name === 'chromium' && width === 320) {
      await code.getByRole('button').click();
      const contents = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(contents.trim().replace(/\r\n/g, '\n'), 'sudo apt install ./KomaBot-amd64.deb');
    }
    const switcher = fixture('.docs-page-actions .docs-language');
    await switcher.focus();
    await switcher.press('Enter');
    const languages = fixture('.docs-language-dialog[open]');
    await open(languages);
    await audit('switcher');
    const links = languages.getByRole('link');
    assert.equal(await links.count(), publishedLocales.length);
    assert.equal(await links.locator('[lang="pt-BR"]').count(), 1);
    assert.equal(await links.filter({ has: page.locator('[lang="ja"]') }).getAttribute('href'), docsRoute('ja', installation));
    assert.equal(await languages.locator('[aria-current="page"]').getAttribute('href'), docsRoute(locale, installation));
    await page.keyboard.press('Escape');
    await hide(languages);
    await page.waitForFunction(() => document.activeElement?.matches('.docs-language'));
    if (width < 1024) {
      const drawerTrigger = fixture('.docs-menu');
      await drawerTrigger.click();
      const drawer = fixture('.docs-navigation-dialog[open]');
      await open(drawer);
      await audit('drawer');
      const chapter = drawer.locator('.docs-folder-row button').first();
      assert.equal(await chapter.getAttribute('aria-expanded'), 'true');
      await drawer.locator(`a[href="${docsRoute(locale, 'getting-started/quick-tour')}"]`).click();
      await page.waitForURL(url + docsRoute(locale, 'getting-started/quick-tour'));
      await hide(drawer);
      await visit(installation);
      const outline = fixture('[data-toc-popover-trigger]');
      await outline.click();
      await fixture('[data-toc-popover] a[href^="#"]').first().click();
      assert.ok(new URL(page.url()).hash);
      await fit();
    }
    const themeButton = fixture('.docs-page-actions .docs-day:visible,.docs-page-actions .docs-night:visible');
    await themeButton.click();
    await page.waitForFunction((skin) => !document.documentElement.classList.contains(skin), theme);
    await themeButton.click();
    await page.waitForFunction((skin) => document.documentElement.classList.contains(skin), theme);
    const searchTrigger = fixture('.docs-search-full button:visible,.docs-search-small button:visible');
    await searchTrigger.focus();
    await searchTrigger.press('Enter');
    const input = fixture('[data-fd-search-dialog-input]');
    await open(input);
    const [term, target] = searchCases[locale][0];
    await input.fill(term);
    const { index } = await (await fetch(`${url}/api/search/${locale}.json`)).json();
    const { title } = Object.values(index.docs.docs).find(({ url: path }) => path === docsRoute(locale, target));
    const result = page.getByRole('option').filter({ has: page.getByText(title, { exact: true }) });
    await open(result.first());
    await audit('search');
    if (locale === 'ja' && name === 'chromium' && width === 390) {
      await input.evaluate((element) => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })));
      assert.ok(await input.isVisible(), 'composition Enter selected a search result');
    }
    await fixture('.docs-search-field button').press('Enter');
    assert.equal(await input.inputValue(), '');
    await input.fill(missingQuery);
    const noResults = {
      en: 'No results found', ar: 'لا توجد نتائج مطابقة', de: 'Keine Ergebnisse gefunden',
      es: 'No se han encontrado resultados', fr: 'Aucun résultat', hi: 'कोई परिणाम नहीं मिला',
      it: 'Nessun risultato', ja: '該当する結果が見つかりません', ko: '결과 없음',
      pl: 'Brak wyników', 'pt-br': 'Nenhum resultado encontrado', ru: 'Ничего не найдено',
      tr: 'Sonuç bulunamadı', uk: 'Нічого не знайдено', vi: 'Không có kết quả',
      zh: '未找到结果', 'zh-tw': '找不到結果',
    }[locale];
    await open(page.getByText(noResults, { exact: true }));
    await input.fill(term);
    await open(result.first());
    await result.first().click();
    await page.waitForURL(url + docsRoute(locale, target));
    await hide(input);
    const indexes = [...new Set(row.requests.filter((path) => path.startsWith('/api/search/')))];
    assert.deepEqual(indexes, [`/api/search/${locale}.json`]);
    const screenshot = fixture('.product-screenshot-trigger').first();
    await screenshot.click();
    const zoom = fixture('.product-screenshot-dialog[open]');
    await open(zoom);
    await audit('zoom');
    await zoom.locator('footer button').click();
    assert.equal(await zoom.locator('[data-full-size="true"]').count(), 1);
    await page.keyboard.press('Escape');
    await hide(zoom);
    await page.waitForFunction(() => document.activeElement?.matches('.product-screenshot-trigger'));
    if (status === 'preview') {
      await visit('index');
      const fallback = fixture('.docs-prose a[href="/docs/self-hosting"]');
      assert.match(await fallback.innerText(), new RegExp(localeRegistry[locale].fallbackSuffix.replace(/[()]/g, '\\$&')));
      assert.equal(await fallback.getAttribute('hreflang'), 'en');
      await fallback.scrollIntoViewIfNeeded();
      if (width >= 1024) await fallback.hover();
      await page.waitForLoadState('networkidle');
      assert.deepEqual(row.requests.filter((path) => {
        const route = splitDocsRoute(path);
        return route && route.locale !== locale;
      }), [], 'another locale was requested without following an explicit fallback');
      await fallback.click();
      await page.waitForURL(`${url}/docs/self-hosting`);
      assert.equal(await fixture('html').getAttribute('lang'), 'en');
    } else {
      await visit('self-hosting/docker-compose');
      await switcher.click();
      await open(languages);
      assert.equal(await languages.locator('a[hreflang="ja"]').getAttribute('href'), '/ja/docs/self-hosting/docker-compose');
      assert.equal(await languages.locator('a[hreflang="ja"] small').count(), 0);
      await page.keyboard.press('Escape');
      await hide(languages);
      if (name === 'chromium' && width === 320) {
        await visit('self-hosting/deploy-vps');
        const longCode = fixture('.docs-code').first();
        await longCode.getByRole('button').click();
        const text = await page.evaluate(() => navigator.clipboard.readText());
        assert.equal(text.replace(/\r\n/g, '\n').trim(), longCommand);
      }
    }
    if (name === 'chromium' && width === 390) {
      await visit('index');
      await page.screenshot({ path: join(evidence, `${locale}-${theme}-${width}.png`), animations: 'disabled' });
    }
    const missing = await page.goto(`${url}${docsRoute(locale, 'index')}/qualification-not-found`);
    assert.equal(missing?.status(), 404);
    await page.waitForFunction(({ tag, dir }) =>
      document.documentElement.lang === tag && document.documentElement.dir === dir, { tag, dir });
    assert.equal(await fixture(`main section[lang="${tag}"] a`).getAttribute('href'), docsRoute(locale, 'index'));
    assert.deepEqual(row.errors, []);
    assert.deepEqual(Object.values(row.axe).flat(), []);
    row.pass = true;
  } catch (error) {
    row.failure = error.stack ?? error.message;
  } finally {
    await context.close();
    console.log(JSON.stringify({ name, locale, theme, width, pass: row.pass ?? false, failure: row.failure }));
  }
}

try {
  const fromBrowser = process.env.QUALIFY_FROM;
  const fromKey = process.env.QUALIFY_FROM_KEY;
  let skipping = Boolean(fromKey);
  for (const name of browserEngines) {
    if (fromBrowser && browserEngines.indexOf(name) < browserEngines.indexOf(fromBrowser)) continue;
    const browser = await engines[name].launch(name === 'chromium' ? { channel: 'chrome' } : {});
    try {
      const widths = mode === 'rapid' ? [390] : name === 'chromium' ? [320, 390, 1440] : [390, 1440];
      for (const locale of publishedLocales) for (const theme of ['dark', 'light']) for (const width of widths) {
        const key = `${name}:${locale}:${theme}:${width}`;
        if (skipping) {
          if (key !== fromKey) continue;
          skipping = false;
        }
        await qualify(browser, name, locale, theme, width);
      }
      const noJS = await browser.newContext({ javaScriptEnabled: false });
      try {
        const page = await noJS.newPage();
        assert.equal((await page.goto(`${url}/ja/docs/qualification-not-found`)).status(), 404);
        for (const locale of publishedLocales) {
          const { tag } = localeRegistry[locale];
          assert.equal(await page.locator(`main section[lang="${tag}"] a`).getAttribute('href'), docsRoute(locale, 'index'));
        }
      } finally {
        await noJS.close();
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((done) => server.close(done));
  await writeFile(join(evidence, `browser-${mode}.json`), `${JSON.stringify(rows, null, 2)}\n`);
}
if (rows.some((row) => !row.pass)) process.exitCode = 1;
