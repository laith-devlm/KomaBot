import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { launchVerificationServer, runControlKomaBot } from '../../../scripts/control-komabot.ts';
import { fixtureApi } from '../../../scripts/testing/preview-fixture.ts';
import { WELCOME_VERSION } from '../../../electron/onboarding-record.mjs';

const { values } = parseArgs({ options: {
  output: { type: 'string' },
  playwright: { type: 'string' },
  locales: { type: 'string' },
  'scratch-dir': { type: 'string' },
} });

assert.ok(values.output && values.playwright,
  'Usage: node --experimental-strip-types apps/docs/scripts/capture-windows-electron.mjs --playwright PATH/TO/playwright-core/index.mjs --output NEW_REVIEW_DIRECTORY [--locales de,pt-br,ja] [--scratch-dir DIR]');
assert.equal(process.platform, 'win32', 'windows-desktop native Electron capture requires Windows');

const root = fileURLToPath(new URL('../../..', import.meta.url));
const distDir = resolve(root, 'dist');
assert.ok(existsSync(join(distDir, 'index.html')), 'Built renderer dist/index.html is required for unpackaged Electron capture');
const electronExe = resolve(root, 'node_modules/electron/dist/electron.exe');
assert.ok(existsSync(electronExe), 'Local Electron binary node_modules/electron/dist/electron.exe is required');
const electronVersion = JSON.parse(await readFile(resolve(root, 'node_modules/electron/package.json'), 'utf8')).version;

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const productPaths = ['src', 'server', 'scripts', 'shared', 'public', 'electron', 'packages', 'build', 'third_party', 'vite.config.ts', 'package.json'];
const revision = git('rev-parse', 'HEAD');
function verifyRevision() {
  assert.match(revision, /^[a-f0-9]{40}$/);
  assert.equal(git('rev-parse', 'HEAD'), revision, 'Product revision changed during capture');
  assert.equal(git('status', '--porcelain', '--untracked-files=all', '--', ...productPaths), '',
    'Product sources must match the selected revision');
}
verifyRevision();

const output = resolve(values.output);
const publicPath = resolve(root, 'apps/docs/public');
assert.ok(output !== publicPath && !output.startsWith(`${publicPath}\\`),
  'Capture to a review directory, not the docs public directory');
await mkdir(output, { recursive: true });

const { chromium } = await import(pathToFileURL(resolve(values.playwright)).href);

const samples = {
  en: {
    bot: 'Atlas', starter: 'Koma', user: 'Demo reader', workspace: 'Sample workspace',
    prompt: 'This is a local fixture message.',
    reply: 'This is a scripted reply from the isolated workspace.',
  },
  de: {
    bot: 'Atlas', starter: 'Koma', user: 'Demo-Leser', workspace: 'Beispiel-Arbeitsbereich',
    prompt: 'Das ist eine lokale Testnachricht.',
    reply: 'Das ist eine vorgegebene Antwort aus dem isolierten Arbeitsbereich.',
  },
  'pt-br': {
    bot: 'Atlas', starter: 'Koma', user: 'Leitor demo', workspace: 'Espaço de exemplo',
    prompt: 'Esta é uma mensagem de teste local.',
    reply: 'Esta é uma resposta preparada no espaço de trabalho isolado.',
  },
  ja: {
    bot: 'Atlas', starter: 'Koma', user: 'デモ読者', workspace: 'サンプルワークスペース',
    prompt: 'これはローカル検証用のテストメッセージです。',
    reply: 'これは分離されたワークスペースからの定型返信です。',
  },
};

const selectedLocales = values.locales
  ? values.locales.split(',').map((item) => item.trim()).filter(Boolean)
  : ['de', 'pt-br', 'ja'];
for (const locale of selectedLocales) {
  assert.ok(Object.hasOwn(samples, locale), `Unsupported locale: ${locale}`);
}

const scratchBase = values['scratch-dir'] ? resolve(values['scratch-dir']) : tmpdir();
await mkdir(scratchBase, { recursive: true });
const work = await mkdtemp(join(scratchBase, 'komabot-electron-capture-'));

const captures = [];
const audit = [];

async function waitForDevToolsPort(userDataDir, child, logs, timeoutMs = 30_000) {
  const portFile = join(userDataDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Electron exited early with code ${child.exitCode}\n${logs.join('')}`);
    }
    const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(logs.join(''));
    if (match) return Number(match[1]);
    try {
      const text = await readFile(portFile, 'utf8');
      const port = Number(text.split(/\r?\n/)[0]?.trim());
      if (Number.isInteger(port) && port > 0) return port;
    } catch {}
    await new Promise((done) => setTimeout(done, 150));
  }
  throw new Error(`Timed out waiting for Electron DevTools port\n${logs.join('')}`);
}

async function waitForAppPage(browser, origin, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.url().startsWith(origin)) return page;
      }
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  const urls = browser.contexts().flatMap((c) => c.pages().map((p) => p.url()));
  throw new Error(`Main Electron window never navigated to ${origin}; saw: ${JSON.stringify(urls)}`);
}

async function stopElectronChild(browser, child) {
  if (browser) {
    try { await browser.close(); } catch {}
  }
  if (!child) return;
  if (child.exitCode === null) {
    try { child.kill(); } catch {}
    await new Promise((done) => {
      const timer = setTimeout(done, 2_000);
      child.once('exit', () => { clearTimeout(timer); done(); });
    });
  }
  if (child.exitCode === null && child.pid) {
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
  }
}

try {
  const platformEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL', 'TZ', 'PATH',
      'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'COMPUTERNAME', 'PROGRAMDATA', 'PUBLIC',
      'PROGRAMFILES', 'PROGRAMFILES(X86)', 'COMMONPROGRAMFILES'].includes(key.toUpperCase())));

  for (const locale of selectedLocales) {
    const sample = samples[locale];
    const replyPath = join(work, `reply-${locale}.txt`);
    await writeFile(replyPath, sample.reply, 'utf8');

    const fixture = await launchVerificationServer(
      { ...platformEnv, FAKE_CLAUDE_TOOL_CALLS: '[]', FAKE_CLAUDE_REPLY_FILE: replyPath },
      undefined, undefined, undefined, undefined, undefined, [], undefined, distDir,
    );
    try {
      const origin = fixture.info.url;
      assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      const api = fixtureApi(origin, { headers: { origin } });
      const cli = (command, ...args) => runControlKomaBot([command, ...args, '--url', origin]);
      const { bots: [starter] } = await cli('bots');
      await api('PATCH', `/api/bots/${starter.id}/profile`, { name: sample.starter });
      await api('PUT', '/api/config', {
        language: locale,
        computerName: sample.workspace,
        profile: { name: sample.user },
        onboarding: {
          completedAt: new Date().toISOString(),
          version: WELCOME_VERSION,
          hintsSeen: ['grok-move-2026-11', 'github-star-dismissed', 'whats-new-2026-11'],
        },
      });
      await api('POST', '/api/presence/active', { source: 'desktop', timeZone: 'UTC', language: locale });
      const { bot } = await cli('new-bot', '--name', sample.bot);
      const turn = await cli('run', '--bot', bot.id, '--text', sample.prompt, '--wait', 'job', '--timeout', '60');
      assert.equal(turn.state, 'completed');

      for (const [theme, skin] of [['dark', 'midnight'], ['light', 'daylight']]) {
        const profileRoot = await mkdtemp(join(work, `electron-${locale}-${skin}-`));
        const userDataDir = join(profileRoot, 'userData');
        const homeDir = join(profileRoot, 'home');
        const appDataDir = join(profileRoot, 'AppData', 'Roaming');
        const localAppDataDir = join(profileRoot, 'AppData', 'Local');
        const dataDir = join(profileRoot, 'komabot-data');
        for (const dir of [userDataDir, homeDir, appDataDir, localAppDataDir, dataDir]) {
          await mkdir(dir, { recursive: true });
        }
        await writeFile(join(userDataDir, 'desktop-prefs.json'), JSON.stringify({
          language: locale,
          windowFrame: true,
          railHidden: false,
          seen: ['whats-new-2026-11', 'grok-move-2026-11'],
        }), 'utf8');

        const logs = [];
        const child = spawn(electronExe, ['.', '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`], {
          cwd: root,
          env: {
            ...platformEnv,
            ELECTRON_START_URL: origin,
            APPDATA: appDataDir,
            LOCALAPPDATA: localAppDataDir,
            KOMABOT_DATA_DIR: dataDir,
            TMPDIR: profileRoot,
            TEMP: profileRoot,
            TMP: profileRoot,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        child.stdout?.on('data', (chunk) => logs.push(String(chunk)));
        child.stderr?.on('data', (chunk) => logs.push(String(chunk)));

        let browser;
        try {
          const port = await waitForDevToolsPort(userDataDir, child, logs);
          browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
          const mainPage = await waitForAppPage(browser, origin);
          await mainPage.waitForLoadState('domcontentloaded');
          await mainPage.evaluate(({ locale, skin }) => {
            localStorage.setItem('komabot-language', locale);
            localStorage.setItem('komabot-skin', skin);
            localStorage.setItem('github-star-dismissed', '1');
          }, { locale, skin });
          await mainPage.reload({ waitUntil: 'domcontentloaded' });

          await mainPage.waitForFunction(({ locale, skin }) =>
            document.documentElement.lang.toLowerCase() === locale &&
            document.dir === (locale === 'ar' ? 'rtl' : 'ltr') &&
            document.documentElement.dataset.skin === skin,
          { locale, skin }, { timeout: 25_000 });

          await mainPage.locator('[data-window-frame-bar]').waitFor({ timeout: 15_000 });
          await mainPage.locator('[data-window-place]').waitFor({ timeout: 15_000 });
          await mainPage.getByRole('log').getByText(sample.prompt, { exact: true }).waitFor({ timeout: 15_000 });
          await mainPage.getByRole('log').getByText(sample.reply, { exact: true }).waitFor({ timeout: 15_000 });

          const welcome = mainPage.locator('[data-komabot-welcome]');
          try {
            await welcome.waitFor({ state: 'visible', timeout: 6_000 });
            await welcome.locator('[data-komabot-welcome-later]').click();
            await welcome.waitFor({ state: 'hidden', timeout: 10_000 });
          } catch {}
          assert.equal(await welcome.isVisible(), false, 'Welcome modal must be dismissed before screenshot');

          const runtimeInfo = await mainPage.evaluate(async () => {
            await document.fonts.ready;
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
            return {
              lang: document.documentElement.lang,
              dir: document.documentElement.dir,
              skin: document.documentElement.dataset.skin,
              dpr: window.devicePixelRatio,
              innerWidth: window.innerWidth,
              innerHeight: window.innerHeight,
              hasDesktopBridge: Boolean(window.komabot),
              placeTitle: document.querySelector('[data-window-place]')?.textContent?.trim() ?? null,
              visibleLines: document.body.innerText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
            };
          });
          assert.equal(runtimeInfo.hasDesktopBridge, true, 'Expected real Electron preload bridge');

          const png = await mainPage.screenshot({ animations: 'disabled', caret: 'hide', timeout: 15_000 });
          assert.ok(png.length > 10_000, `Unexpectedly small Electron PNG for ${locale} ${skin}`);
          const width = png.readUInt32BE(16);
          const height = png.readUInt32BE(20);
          assert.ok(width >= 800 && height >= 600, `Unexpected Electron dimensions ${width}×${height}`);

          const name = `windows-electron-${locale}-${skin}.png`;
          await writeFile(join(output, name), png, { flag: 'wx' });
          captures.push({
            locale,
            theme,
            platform: 'windows',
            electron: electronVersion,
            width,
            height,
            productRevision: revision,
            path: `/screenshots/${name}`,
            sha256: createHash('sha256').update(png).digest('hex'),
          });
          audit.push({
            id: 'windows-desktop',
            locale,
            theme,
            skin,
            electron: electronVersion,
            width,
            height,
            ...runtimeInfo,
          });
          console.log(`windows-desktop ${locale} ${theme} (${skin}): ${width}×${height} place=${JSON.stringify(runtimeInfo.placeTitle)}`);
        } finally {
          await stopElectronChild(browser, child);
        }
      }
    } finally {
      await fixture.close();
    }
  }

  verifyRevision();
  const manifest = {
    scenarios: {
      'windows-desktop': {
        priority: 'P0',
        method: 'native-electron',
        verification: 'runtime-verified',
        exception: 'Unpackaged Windows Electron shell using the real built renderer against a disposable loopback server. The reply was scripted. This does not verify the Windows installer.',
        captures,
      },
    },
  };
  await writeFile(join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx' });
  await writeFile(join(output, 'audit.json'), `${JSON.stringify({ productRevision: revision, electronVersion, audit }, null, 2)}\n`, { flag: 'wx' });
} finally {
  await rm(work, { recursive: true, force: true });
}
