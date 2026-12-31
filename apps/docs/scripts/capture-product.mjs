import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { launchVerificationServer, runControlKomaBot } from '../../../scripts/control-komabot.ts';
import { buildStaticPreview, fixtureApi } from '../../../scripts/testing/preview-fixture.ts';
import { credentialStoreFlags } from '../../../server/browser/egress/gate.ts';
import { WELCOME_VERSION } from '../../../electron/onboarding-record.mjs';

const { values } = parseArgs({ options: {
  output: { type: 'string' },
  playwright: { type: 'string' },
  chrome: { type: 'string' },
  extended: { type: 'boolean' },
  groups: { type: 'string' },
  locales: { type: 'string' },
  scenarios: { type: 'string' },
  'scratch-dir': { type: 'string' },
} });
assert.ok(values.output && values.playwright,
  'Usage: node --experimental-strip-types apps/docs/scripts/capture-product.mjs --playwright PATH/TO/playwright-core/index.mjs --output NEW_REVIEW_DIRECTORY [--chrome PATH/TO/CHROME] [--locales en,ar] [--scenarios first-bot,bot-approvals] [--scratch-dir DIR]');
const root = fileURLToPath(new URL('../../..', import.meta.url));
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
assert.ok(output !== publicPath && !output.startsWith(`${publicPath}${process.platform === 'win32' ? '\\' : '/'}`),
  'Capture to a review directory, not the docs public directory');
await mkdir(output);
const { chromium } = await import(pathToFileURL(resolve(values.playwright)).href);
const assets = {};
const incomplete = [];
const audit = [];
const viewport = { width: 1280, height: 800 };
const wantedScenarios = values.scenarios ? new Set(values.scenarios.split(',').map((item) => item.trim()).filter(Boolean)) : null;
const includesScenario = (id) => !wantedScenarios || wantedScenarios.has(id);
const enPack = JSON.parse(await readFile(join(root, 'src/locales/en.json'), 'utf8'));
const strings = {
  en: {
    bot: 'Atlas', starter: 'Koma', user: 'Demo reader',
    workspace: 'Sample workspace', room: 'Book swap planning',
    memoryNote: 'Put the action items first in weekly summaries.',
    attachmentPrompt: 'List the titles from the attached sample reading list.',
    attachmentReply: 'One title: The Wind in the Willows.',
    routineReply: 'The sample reading roundup is ready for review.',
    skillDescription: 'Format reading notes into three short bullets.',
    prompt: 'Make a short checklist for our neighborhood book swap.',
    reply: '## Book swap checklist\n\n- Set up separate tables for children’s books and adult books.\n- Bring a few spare labels and a box for donations.\n- Set aside the last 15 minutes to sort leftover books.',
    routine: 'Prepare a reading roundup', instructions: 'List three books from the sample reading list and summarize each in one sentence.',
  },
  ar: {
    bot: 'أطلس', starter: 'كوما', user: 'قارئ تجريبي',
    workspace: 'مساحة عمل تجريبية', room: 'التخطيط لتبادل الكتب',
    memoryNote: 'ضع بنود العمل أولًا في الملخص الأسبوعي.',
    attachmentPrompt: 'اذكر عناوين الكتب من قائمة القراءة التجريبية المرفقة.',
    attachmentReply: 'عنوان واحد: الريح في الصفصاف.',
    routineReply: 'ملخّص القراءات التجريبي جاهز للمراجعة.',
    skillDescription: 'نسّق ملاحظات القراءة في ثلاث نقاط موجزة.',
    prompt: 'أعدّ قائمة قصيرة لتنظيم فعالية تبادل الكتب في الحي.',
    reply: '## قائمة تجهيز فعالية تبادل الكتب\n\n- خصّص طاولات منفصلة لكتب الأطفال وكتب الكبار.\n- أحضر ملصقات إضافية وصندوقًا للتبرعات.\n- خصّص آخر ربع ساعة لفرز الكتب المتبقية.',
    routine: 'إعداد ملخّص للقراءات', instructions: 'اختر ثلاثة كتب من قائمة القراءة التجريبية ولخّص كل كتاب في جملة واحدة.',
  },
  de: {
    bot: 'Atlas', starter: 'Koma', user: 'Demo-Leser',
    workspace: 'Beispiel-Arbeitsbereich', room: 'Planung Büchertausch',
    memoryNote: 'Stelle offene Aufgaben in Wochenzusammenfassungen an den Anfang.',
    attachmentPrompt: 'Nenne die Titel aus der angehängten Beispiel-Leseliste.',
    attachmentReply: 'Ein Titel: Der Wind in den Weiden.',
    routineReply: 'Die Beispiel-Leseübersicht ist bereit zur Durchsicht.',
    skillDescription: 'Formatiere Lesenotizen in drei kurze Stichpunkte.',
    prompt: 'Erstelle eine kurze Checkliste für unseren Büchertausch in der Nachbarschaft.',
    reply: '## Checkliste für den Büchertausch\n\n- Getrennte Tische für Kinderbücher und Bücher für Erwachsene aufstellen.\n- Ein paar Ersatzetiketten und eine Kiste für Spenden mitbringen.\n- Die letzten 15 Minuten zum Sortieren übrig gebliebener Bücher einplanen.',
    routine: 'Leseübersicht vorbereiten', instructions: 'Nenne drei Bücher aus der Beispiel-Leseliste und fasse jedes in einem Satz zusammen.',
  },
  'pt-br': {
    bot: 'Atlas', starter: 'Koma', user: 'Leitor demo',
    workspace: 'Espaço de exemplo', room: 'Organização da troca de livros',
    memoryNote: 'Coloque os próximos passos no início dos resumos semanais.',
    attachmentPrompt: 'Liste os títulos da lista de leitura de exemplo anexada.',
    attachmentReply: 'Um título: O Vento nos Salgueiros.',
    routineReply: 'O resumo da lista de leitura de exemplo está pronto para revisão.',
    skillDescription: 'Formate anotações de leitura em três tópicos curtos.',
    prompt: 'Faça uma lista curta de preparação para a troca de livros do bairro.',
    reply: '## Lista para a troca de livros\n\n- Separe mesas diferentes para livros infantis e adultos.\n- Leve etiquetas extras e uma caixa para doações.\n- Reserve os últimos 15 minutos para organizar os livros que sobrarem.',
    routine: 'Preparar resumo de leitura', instructions: 'Liste três livros da lista de leitura de exemplo e resuma cada um em uma frase.',
  },
  ja: {
    bot: 'Atlas', starter: 'Koma', user: 'デモ読者',
    workspace: 'サンプルワークスペース', room: '本の交換会の計画',
    memoryNote: '週次サマリーではアクション項目を先頭に書く。',
    attachmentPrompt: '添付したサンプル読書リストからタイトルを挙げてください。',
    attachmentReply: 'タイトルの例：たのしい川べ。',
    routineReply: 'サンプル読書まとめのレビュー準備ができました。',
    skillDescription: '読書メモを3つの短い箇条書きにまとめる。',
    prompt: '地域の本の交換会に向けた短いチェックリストを作ってください。',
    reply: '## 本の交換会チェックリスト\n\n- 児童書と一般書でテーブルを分けて準備する。\n- 予備のラベル数枚と寄付用の箱を用意する。\n- 最後の15分を残った本の仕分けにあてる。',
    routine: '読書まとめを作成する', instructions: 'サンプル読書リストから3冊を選び、それぞれ1文で要約する。',
  },
};

async function capture(browser, origin, locale, theme, sample, fixtureTools) {
  const skin = theme === 'dark' ? 'midnight' : 'daylight';
  const pack = JSON.parse(await readFile(join(root, 'src/locales', `${locale}.json`), 'utf8'));
  const fallbackKeys = new Set();
  const t = (key, params = {}) => {
    const template = typeof pack[key] === 'string' ? pack[key] : enPack[key];
    assert.equal(typeof template, 'string', `Missing product label for ${key} (${locale})`);
    if (typeof pack[key] !== 'string' && locale !== 'en') fallbackKeys.add(key);
    return template.replace(/\{(\w+)\}/g, (match, name) => params[name] ?? match);
  };
  const context = await browser.newContext({ viewport, colorScheme: theme, reducedMotion: 'reduce',
    locale, timezoneId: 'UTC', serviceWorkers: 'block', acceptDownloads: false });
  try {
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.routeWebSocket('**/*', (socket) => new URL(socket.url()).origin.replace(/^ws/, 'http') === origin
      ? socket.connectToServer() : socket.close());
    await context.addInitScript(({ locale, skin }) => {
      localStorage.setItem('komabot-language', locale);
      localStorage.setItem('komabot-skin', skin);
      localStorage.setItem('github-star-dismissed', '1');
    }, { locale, skin });
    const page = await context.newPage();
    page.setDefaultTimeout(12_000);
    await page.clock.setFixedTime(new Date(sample.now));
    const button = (key, params) => page.getByRole('button', { name: t(key, params), exact: true });
    const dialog = () => page.getByRole('dialog').last();
    async function shot(id, priority, exception, target) {
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      const data = await (target ?? page).screenshot({ animations: 'disabled', caret: 'hide', timeout: 12_000 });
      assert.ok(data.length > 6_000, `${id}: unexpectedly small PNG`);
      const visibleText = await (target ?? page.locator('body')).innerText();
      const name = `${id}-${locale}-${theme}.png`;
      await writeFile(join(output, name), data, { flag: 'wx' });
      const width = data.readUInt32BE(16), height = data.readUInt32BE(20);
      assert.ok(width >= 280 && height >= 100, `${id}: unexpected dimensions ${width}×${height}`);
      assets[id] ??= { priority, method: 'renderer-fixture', verification: 'fixture-ui', exception, captures: [] };
      assets[id].captures.push({ path: `/screenshots/${name}`, locale, theme,
        sha256: createHash('sha256').update(data).digest('hex'), productRevision: revision, width, height,
        platform: process.platform === 'win32' ? 'windows-chromium' : `${process.platform}-chromium` });
      audit.push({ id, locale, theme, width, height, lookupFallbacks: [...fallbackKeys], visibleLines: visibleText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) });
      console.log(`${id} ${locale} ${theme}: ${width}×${height}`);
    }

    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await page.waitForFunction(({ locale, skin }) => document.documentElement.lang.toLowerCase() === locale &&
      document.dir === (locale === 'ar' ? 'rtl' : 'ltr') && document.documentElement.dataset.skin === skin, { locale, skin });
    const profile = button('chat.openProfileAria', { name: sample.bot }).first();
    const welcome = page.locator('[data-komabot-welcome]');
    await welcome.waitFor();
    if (!values.extended && includesScenario('helper-introduction')) await shot('helper-introduction', 'P1', 'The local renderer displays this card after setup. The fixture does not cover the native installer or initial account and provider steps.');
    await welcome.locator('[data-komabot-welcome-later]').click();
    await welcome.waitFor({ state: 'hidden' });
    await page.getByRole('log').getByText(sample.prompt, { exact: true }).waitFor();
    await page.getByRole('log').getByText(sample.reply.split('\n')[0].slice(3), { exact: true }).waitFor();
    if (values.extended) {
      const settings = async () => {
        const account = page.locator('button:has([data-sidebar-account])')
          .or(button('sidebar.profile.you')).or(page.getByRole('button', { name: sample.user }));
        await account.filter({ visible: true }).first().click();
        await page.locator('[data-menu-key="settings"]:visible').click();
        await page.locator('[data-settings-page-open]').waitFor();
      };
      const go = async (id) => page.locator(`[data-settings-page="${id}"]`).first().click();
      const scene = async (id, action, reset = true) => {
        if (values.groups && !values.groups.split(',').includes(id)) return;
        try {
          await action();
        } catch (error) {
          incomplete.push({ id, locale, theme, error: String(error).split('\n').slice(0, 4).join('\n') });
          console.warn(`${id} ${locale} ${theme}: ${String(error).split('\n')[0]}`);
        }
        if (reset) {
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.getByRole('log').getByText(sample.prompt, { exact: true }).waitFor();
        }
      };
      const record = (id, note, target) => shot(id, 'P1', note, target);
      await scene('model-selection', async () => {
        await page.locator('button[data-tour="model"]:visible').first().click();
        await page.locator('[data-model-picker-content]').waitFor();
        await record('model-selection', 'Shows the model picker and its current selection. No provider account was used.', page.locator('[data-model-picker-content]'));
      });
      await scene('workspace-settings', async () => {
        await settings();
        await record('workspace-settings', 'Settings from a disposable local workspace.', dialog());
        await go('ai');
        await page.locator('[data-settings-page-body="ai"]').waitFor();
        await record('provider-settings', 'Shows provider setup options with a fake local engine. No provider authentication was performed.', dialog());
        await go('vault');
        await page.locator('[data-vault][aria-busy="false"]').waitFor();
        await record('vault-empty', 'An empty local Vault. No secrets or third-party accounts were added.', dialog());
      });
      await scene('workspace-backup', async () => {
        await settings();
        await go('transfer');
        const actions = page.locator('[data-settings-page-body="transfer"]');
        await actions.locator('[data-backup-import]').waitFor();
        await actions.locator('[data-backup-export]').waitFor();
        await record('workspace-backup', 'Import and export controls from an admin fixture. No backup password or file was entered.', dialog());
      });
      await scene('mcp-editor', async () => {
        await button('sidebar.connectApps').click();
        await page.locator('[data-apps-filter="mcp"]').click();
        await page.locator('[data-mcp-servers]').waitFor();
        await record('mcp-list', 'Initial MCP list before adding a connection. The fixture contains no external MCP service.', dialog());
        await dialog().getByRole('button', { name: RegExp(`^(?:${t('mcp.addServer')}|${t('apps.mcp.add')})$`) }).click();
        await page.locator('[data-mcp-editor]').waitFor();
        await record('mcp-editor', 'Configuration form only. No MCP credentials or remote endpoint were used.', dialog());
        const editor = page.locator('[data-mcp-editor]');
        await editor.getByRole('textbox').first().fill('{');
        await editor.getByRole('alert').waitFor();
        await record('mcp-invalid', 'Local validation rejects malformed JSON before any network request.', dialog());
        await editor.getByRole('textbox').first().fill('https://mcp.example.com/mcp');
        await editor.getByRole('status').waitFor();
        await record('mcp-recovery', 'The editor recognizes the corrected example URL. The endpoint was not contacted.', dialog());
      });
      for (const [name, detail] of [['memory','Local memory settings in the bot library.'], ['skills','The bot’s skills view before importing a skill.']]) {
        await scene(name, async () => {
          await profile.click();
          await page.locator('[data-panel-tab="library"]').click();
          await page.locator(`[data-panel-page="${name}"]`).click();
          await page.locator(`[data-panel-page-view="${name}"]`).waitFor();
          await record(name, detail, dialog());
        });
      }
      await scene('skill-assigned', async () => {
        const { api, bot } = fixtureTools;
        await api('PATCH', '/api/config', { features: { skillsLibrary: true } });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByRole('log').getByText(sample.prompt, { exact: true }).waitFor();
        await settings();
        await go('bots');
        const library = page.locator('[data-settings-block="skills"]');
        const name = 'reading-notes';
        await library.getByRole('textbox', { name: t('skills.library.importTitle') })
          .fill(`---\nname: ${name}\ndescription: ${sample.skillDescription}\n---\n\n${sample.skillDescription}\n`);
        await button('skills.library.importButton').click();
        await button('skills.library.view', { skill: name }).waitFor();
        await library.getByRole('switch', { name: t('skills.library.enable', { skill: name }) }).click();
        await button('skills.enableReviewed').click();
        await library.getByRole('switch', { name: t('skills.library.disable', { skill: name }) }).waitFor();
        await library.getByRole('combobox', { name: t('skills.library.assignLabel') }).selectOption(bot.id);
        await button('skills.library.assign').click();
        await button('skills.library.removeAssignment', { bot: sample.bot }).waitFor();
        const { skills } = await api('GET', '/api/skills-library');
        const assigned = skills.find((skill) => skill.name === name);
        assert.ok(assigned?.enabled);
        assert.deepEqual(assigned.assignedBots.map(({ id }) => id), [bot.id]);
        await record('skill-assigned', 'A sample skill was imported, reviewed, enabled, and assigned in a fixture with the conditional Skills library enabled.', dialog());
      });
      await scene('memory-saved', async () => {
        const openMemory = async () => {
          await profile.click();
          await page.locator('[data-panel-tab="library"]').click();
          await page.locator('[data-panel-page="memory"]').click();
        };
        await openMemory();
        const form = page.locator('[data-panel-form="memory-add"]');
        const note = page.locator('[data-memory-note]').getByText(sample.memoryNote, { exact: true });
        await form.getByRole('textbox').fill(sample.memoryNote);
        await form.getByRole('button', { name: t('common.add') }).click();
        await note.waitFor();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByRole('log').getByText(sample.prompt, { exact: true }).waitFor();
        await openMemory();
        await note.waitFor();
        await record('memory-saved', 'A sample memory note saved through the renderer and verified after reloading.', dialog());
        await page.locator('[data-memory-note]').filter({ hasText: sample.memoryNote })
          .getByRole('button', { name: t('botPanel.memory.forget') }).click();
        await note.waitFor({ state: 'hidden' });
      });
      await scene('computer-panel', async () => {
        await profile.click();
        await page.locator('[data-panel-tab="computer"]').click();
        await page.locator('[data-panel-action="open-computer"]').click();
        await page.locator('[data-computer-panel]').waitFor();
        await record('computer-panel', 'Computer panel in a fixture without a connected desktop. No screen or input control was exercised.');
      });
      await scene('attachment', async () => {
        const filename = 'reading-list.txt';
        await page.locator('input[type="file"]:not([accept^="image/"])').first().setInputFiles({
          name: filename, mimeType: 'text/plain', buffer: Buffer.from('Sample reading list\nThe Wind in the Willows\n'),
        });
        await page.getByText(filename, { exact: true }).first().waitFor();
        await record('attachment', 'A sample text file uploaded to the disposable composer. The file was not sent to a provider.');
        await fixtureTools.setReply(sample.attachmentReply);
        await page.getByRole('textbox', { name: t('composer.placeholder.bot', { name: sample.bot }) }).fill(sample.attachmentPrompt);
        await button('composer.send.message').click();
        const log = page.getByRole('log');
        await log.getByText(sample.attachmentPrompt, { exact: true }).waitFor();
        await log.getByText(filename, { exact: true }).first().waitFor();
        await fixtureTools.cli('wait', '--bot', fixtureTools.bot.id, '--for', 'job', '--timeout', '30');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await log.getByText(sample.attachmentPrompt, { exact: true }).waitFor();
        await log.getByText(filename, { exact: true }).first().waitFor();
        await log.getByText(sample.attachmentReply, { exact: true }).waitFor();
        await record('attachment-sent', 'The sample file and message remain visible after reloading the fixture. No provider processed the file.');
      });
      await scene('routine-run', async () => {
        const { api } = fixtureTools;
        await profile.click();
        await page.locator('[data-panel-page="routines"]').click();
        await dialog().getByPlaceholder(t('routines.editor.titlePlaceholder')).fill(sample.routine);
        await dialog().getByPlaceholder(t('routines.editor.instructionsPlaceholder')).fill(sample.instructions);
        await button('routines.repeat.weekdays').click();
        await button('automations.editor.app.save').click();
        const listItem = page.getByRole('article', { name: sample.routine });
        await listItem.waitFor();
        const { routines } = await api('GET', '/api/routines');
        const routine = routines.find(({ name, botId }) => name === sample.routine && botId === fixtureTools.bot.id);
        assert.ok(routine, 'Saved routine is missing');
        await listItem.getByRole('button', { name: t('routines.logsFor', { name: sample.routine }) }).click();
        await page.locator('[data-tour="automations-page"]').waitFor();
        await page.getByRole('button', { name: sample.routine, exact: true }).click();
        const panel = page.getByRole('complementary', { name: t('automations.panel.label') });
        await fixtureTools.setReply(sample.routineReply);
        await panel.getByRole('button', { name: t('automations.runNow'), exact: true }).click();
        await panel.getByText(sample.routineReply, { exact: true }).waitFor({ timeout: 30_000 });
        const { runs } = await api('GET', '/api/routines');
        assert.equal(runs.find(({ routineId }) => routineId === routine.id)?.status, 'completed');
        await record('routine-run', 'The routine was saved and run manually in the renderer with the local fake engine. This does not exercise the scheduler.', panel);
      });
      await scene('inspector', async () => {
        await profile.click();
        await page.locator('[data-panel-item="inspector"]').click();
        await page.locator(`[aria-label="${t('inspector.title')}"]`).waitFor();
        await record('inspector', 'Inspector view of a completed turn in the fake-engine fixture.');
      });
      await scene('advanced-mode', async () => {
        await page.evaluate(() => localStorage.setItem('komabot-advanced-mode', '1'));
        await page.reload({ waitUntil: 'domcontentloaded' });
        await settings();
        await page.locator('[data-settings-advanced]').waitFor();
        await record('advanced-mode', 'Settings in Advanced mode on the same disposable workspace.', dialog());
        await page.evaluate(() => localStorage.setItem('komabot-advanced-mode', '0'));
      });
      await scene('local-group', async () => {
        const other = await fixtureTools.cli('new-bot', '--name', 'Lumen');
        await fixtureTools.cli('new-channel', '--name', sample.room, '--members', `${fixtureTools.bot.id},${other.bot.id}`);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.getByText(sample.room, { exact: true }).first().click();
        await page.getByRole('log').waitFor();
        await record('local-group', 'A group conversation created on the local workspace. It does not represent a Cloud or organization.');
      }, false);
      return;
    }
    if (includesScenario('first-bot')) {
      await shot('first-bot', 'P0', 'The local server saved this conversation and completed the turn; the response is scripted by the repository fake engine, not a provider.');
    }

    if (includesScenario('bot-approvals') || includesScenario('routine-editor')) {
      await profile.click();
    }
    if (includesScenario('bot-approvals')) {
      await button('botPanel.page.settings').click();
      await button('botSettings.simple.ask').waitFor();
      await shot('bot-approvals', 'P0', 'Shows the approval setting; no external action or approval decision was exercised.', dialog());
      await page.keyboard.press('Escape');
    }
    if (includesScenario('routine-editor')) {
      await page.locator('[data-panel-page="routines"]').click();
      await dialog().getByPlaceholder(t('routines.editor.titlePlaceholder')).fill(sample.routine);
      await dialog().getByPlaceholder(t('routines.editor.instructionsPlaceholder')).fill(sample.instructions);
      await button('routines.repeat.weekdays').click();
      await shot('routine-editor', 'P1', 'This screenshot shows an unsaved local routine. A separate fixture check covers saving and running a routine with the fake engine.', dialog());
      await page.keyboard.press('Escape');
    }
    if (includesScenario('apps-catalog')) {
      const closePanel = button('botSettings.simple.close').first();
      if (await closePanel.isVisible()) await closePanel.click();
      await button('sidebar.connectApps').click();
      await page.getByRole('textbox', { name: t('connectors.searchPlaceholder'), exact: true }).waitFor();
      await shot('apps-catalog', 'P1', 'Catalog only. No external app was authorized or used; vendor names and descriptions may remain in English.', dialog());
    }
  } finally {
    await context.close();
  }
}

const scratchBase = values['scratch-dir'] ? resolve(values['scratch-dir']) : tmpdir();
await mkdir(scratchBase, { recursive: true });
const work = await mkdtemp(join(scratchBase, 'komabot-docs-capture-'));
const selectedLocales = values.locales
  ? values.locales.split(',').map((item) => item.trim()).filter(Boolean)
  : ['en', 'ar'];
for (const locale of selectedLocales) {
  assert.ok(Object.hasOwn(strings, locale), `Unsupported capture locale: ${locale}`);
}
let build, browser;
try {
  build = await buildStaticPreview({ entry: '/scripts/testing/threads-preview.tsx', title: 'KomaBot' });
  verifyRevision();
  browser = await chromium.launch({ ...(values.chrome ? { executablePath: resolve(values.chrome) } : { channel: 'chrome' }),
    args: credentialStoreFlags() });
  const platformEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL', 'TZ'].includes(key.toUpperCase())));
  const replyPath = join(work, 'reply.txt');
  const variants = selectedLocales.flatMap((locale) =>
    ['dark', 'light'].map((theme) => ({ locale, sample: strings[locale], theme })));
  for (const { locale, sample, theme } of variants) {
    await writeFile(replyPath, sample.reply);
    const fixture = await launchVerificationServer({ ...platformEnv, FAKE_CLAUDE_TOOL_CALLS: '[]', FAKE_CLAUDE_REPLY_FILE: replyPath },
      undefined, undefined, undefined, undefined, undefined, [], undefined, build.directory);
    try {
      const origin = fixture.info.url;
      assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      const api = fixtureApi(origin, { headers: { origin } });
      const cli = (command, ...args) => runControlKomaBot([command, ...args, '--url', origin]);
      const { bots: [starter] } = await cli('bots');
      await api('PATCH', `/api/bots/${starter.id}/profile`, { name: sample.starter });
      await api('PUT', '/api/config', { language: locale, computerName: sample.workspace, profile: { name: sample.user },
        onboarding: { completedAt: new Date().toISOString(), version: WELCOME_VERSION,
          hintsSeen: ['grok-move-2026-11', 'github-star-dismissed'] } });
      await api('POST', '/api/presence/active', { source: 'desktop', timeZone: 'UTC', language: locale });
      const { bot } = await cli('new-bot', '--name', sample.bot);
      const turn = await cli('run', '--bot', bot.id, '--text', sample.prompt, '--wait', 'job', '--timeout', '60');
      assert.equal(turn.state, 'completed');
      const tail = await cli('messages', '--bot', bot.id, '--task', turn.taskId, '--limit', '10');
      assert.ok(tail.messages.some(({ role, text }) => role === 'user' && text === sample.prompt));
      assert.ok(tail.messages.some(({ role, text }) => role === 'bot' && text === sample.reply));
      const now = Date.now();
      await capture(browser, origin, locale, theme, { ...sample, now }, { api, cli, bot, setReply: (text) => writeFile(replyPath, text) });
    } finally {
      await fixture.close();
    }
  }
  verifyRevision();
  await writeFile(join(output, 'manifest.json'), `${JSON.stringify({ scenarios: assets }, null, 2)}\n`, { flag: 'wx' });
  await writeFile(join(output, 'audit.json'), `${JSON.stringify({ productRevision: revision, audit }, null, 2)}\n`, { flag: 'wx' });
  if (incomplete.length) {
    await writeFile(join(output, 'incomplete.json'), `${JSON.stringify(incomplete, null, 2)}\n`, { flag: 'wx' });
    process.exitCode = 1;
  }
} finally {
  try { await browser?.close(); } finally {
    try { await build?.close(); } finally { await rm(work, { recursive: true, force: true }); }
  }
}
