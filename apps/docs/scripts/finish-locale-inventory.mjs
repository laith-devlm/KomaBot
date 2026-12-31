import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localeRegistry, knownLocales } from '../lib/locales.mjs';

const content = fileURLToPath(new URL('../content/docs/', import.meta.url));
const titles = {
  de: ['KomaBot-Dokumentation', 'Änderungsprotokoll', 'CLI und API', 'Computer', 'Verbundene Apps', 'Mitwirken', 'Mit Bots arbeiten', 'Erste Schritte', 'Modellanbieter', 'Sicherheit und Datenschutz', 'Selbst hosten', 'Problembehandlung', 'Anwendungsfälle'],
  es: ['Documentación de KomaBot', 'Registro de cambios', 'CLI y API', 'Ordenadores', 'Apps conectadas', 'Contribuir', 'Trabajar con bots', 'Primeros pasos', 'Proveedores de modelos', 'Seguridad y privacidad', 'Autoalojamiento', 'Solución de problemas', 'Casos de uso'],
  fr: ['Documentation KomaBot', 'Journal des modifications', 'CLI et API', 'Ordinateurs', 'Apps connectées', 'Contribuer', 'Travailler avec des bots', 'Premiers pas', 'Fournisseurs de modèles', 'Sécurité et confidentialité', 'Auto-hébergement', 'Dépannage', 'Cas d’usage'],
  hi: ['KomaBot दस्तावेज़', 'परिवर्तन सूची', 'CLI और API', 'कंप्यूटर', 'कनेक्टेड ऐप', 'योगदान', 'बॉट के साथ काम', 'शुरुआत', 'मॉडल प्रोवाइडर', 'सुरक्षा और गोपनीयता', 'स्व-होस्टिंग', 'समस्या निवारण', 'उपयोग के मामले'],
  it: ['Documentazione di KomaBot', 'Registro delle modifiche', 'CLI e API', 'Computer', 'App connesse', 'Contribuire', 'Lavorare con i bot', 'Per iniziare', 'Provider di modelli', 'Sicurezza e privacy', 'Self-hosting', 'Risoluzione dei problemi', 'Casi d’uso'],
  ja: ['KomaBot ドキュメント', '変更履歴', 'CLI と API', 'コンピューター', '連携アプリ', 'コントリビュート', 'ボットの活用', 'はじめに', 'モデルプロバイダー', 'セキュリティとプライバシー', 'セルフホスティング', 'トラブルシューティング', 'ユースケース'],
  ko: ['KomaBot 문서', '변경 기록', 'CLI 및 API', '컴퓨터', '연결된 앱', '기여', '봇으로 작업하기', '시작하기', '모델 제공자', '보안 및 개인정보', '셀프 호스팅', '문제 해결', '사용 사례'],
  pl: ['Dokumentacja KomaBot', 'Dziennik zmian', 'CLI i API', 'Komputery', 'Połączone aplikacje', 'Współtworzenie', 'Praca z botami', 'Pierwsze kroki', 'Dostawcy modeli', 'Bezpieczeństwo i prywatność', 'Hosting własny', 'Rozwiązywanie problemów', 'Zastosowania'],
  'pt-br': ['Documentação do KomaBot', 'Registro de alterações', 'CLI e API', 'Computadores', 'Apps conectados', 'Contribuir', 'Trabalhar com bots', 'Primeiros passos', 'Provedores de modelos', 'Segurança e privacidade', 'Hospedagem própria', 'Solução de problemas', 'Casos de uso'],
  ru: ['Документация KomaBot', 'Журнал изменений', 'CLI и API', 'Компьютеры', 'Подключённые приложения', 'Участие в проекте', 'Работа с ботами', 'Начало работы', 'Провайдеры моделей', 'Безопасность и конфиденциальность', 'Самостоятельный хостинг', 'Устранение неполадок', 'Сценарии использования'],
  tr: ['KomaBot belgeleri', 'Değişiklik günlüğü', 'CLI ve API', 'Bilgisayarlar', 'Bağlı uygulamalar', 'Katkıda bulunma', 'Botlarla çalışma', 'Başlarken', 'Model sağlayıcıları', 'Güvenlik ve gizlilik', 'Kendi sunucunda barındırma', 'Sorun giderme', 'Kullanım örnekleri'],
  uk: ['Документація KomaBot', 'Журнал змін', 'CLI та API', 'Комп’ютери', 'Підключені застосунки', 'Участь у проєкті', 'Робота з ботами', 'Початок роботи', 'Провайдери моделей', 'Безпека і приватність', 'Самостійний хостинг', 'Усунення несправностей', 'Сценарії використання'],
  vi: ['Tài liệu KomaBot', 'Nhật ký thay đổi', 'CLI và API', 'Máy tính', 'Ứng dụng đã kết nối', 'Đóng góp', 'Làm việc với bot', 'Bắt đầu', 'Nhà cung cấp mô hình', 'Bảo mật và quyền riêng tư', 'Tự lưu trữ', 'Khắc phục sự cố', 'Trường hợp sử dụng'],
  zh: ['KomaBot 文档', '更新日志', 'CLI 与 API', '计算机', '已连接的应用', '参与贡献', '使用机器人', '入门', '模型提供方', '安全与隐私', '自托管', '故障排除', '使用场景'],
  'zh-tw': ['KomaBot 文件', '變更紀錄', 'CLI 與 API', '電腦', '已連結的應用程式', '參與貢獻', '使用機器人', '入門', '模型供應商', '安全性與隱私', '自行託管', '疑難排解', '使用情境'],
};
const folders = ['', 'changelog', 'cli-and-api', 'computers', 'connected-apps', 'contributing', 'features', 'getting-started', 'providers', 'security', 'self-hosting', 'troubleshooting', 'use-cases'];

async function englishMeta(folder) {
  return JSON.parse(await readFile(join(content, folder, 'meta.json'), 'utf8'));
}

for (const locale of knownLocales) {
  if (locale === 'en' || locale === 'ar' || !titles[locale]) continue;
  for (const [index, folder] of folders.entries()) {
    const source = await englishMeta(folder);
    const meta = { ...source, title: titles[locale][index] };
    const name = folder ? `${folder}/meta.${locale}.json` : `meta.${locale}.json`;
    const target = join(content, name);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(meta, null, 2)}\n`);
  }
}

const suffixes = Object.fromEntries(knownLocales.filter((locale) => localeRegistry[locale].fallbackSuffix).map((locale) => [locale, localeRegistry[locale].fallbackSuffix]));
async function* mdx(dir, base = '') {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) yield* mdx(path, rel);
    else if (entry.name.endsWith('.mdx')) yield rel.replaceAll('\\', '/');
  }
}
let retargeted = 0;
for await (const rel of mdx(content)) {
  const match = /\.([a-z0-9-]+)\.mdx$/.exec(rel);
  if (!match || !suffixes[match[1]]) continue;
  const locale = match[1];
  const suffix = suffixes[locale];
  const file = join(content, rel);
  const text = await readFile(file, 'utf8');
  const next = text.replace(/\[([^\]]+)\]\((\/docs[^)\s]*)\)/g, (whole, label, href) => {
    if (!label.endsWith(suffix)) return whole;
    retargeted += 1;
    return `[${label.slice(0, -suffix.length)}](/${locale}${href})`;
  });
  if (next !== text) await writeFile(file, next);
}

const manifest = JSON.parse(await readFile(new URL('../public/screenshots/manifest.json', import.meta.url), 'utf8'));
const existing = JSON.parse(await readFile(new URL('../content/screenshot-fallbacks.json', import.meta.url), 'utf8'));
const referenced = new Set();
for await (const rel of mdx(content)) {
  if (rel.includes('.')) continue;
  const text = await readFile(join(content, rel), 'utf8');
  for (const id of text.matchAll(/<ProductScreenshot id="([^"]+)"/g)) referenced.add(id[1]);
}
const fallbacks = {};
for (const locale of knownLocales) {
  if (locale === 'en') continue;
  const reasons = {};
  for (const id of referenced) {
    const captures = manifest.scenarios[id]?.captures ?? [];
    const themes = new Set(captures.filter((capture) => capture.locale === locale).map((capture) => capture.theme));
    if (themes.has('dark') && themes.has('light')) continue;
    reasons[id] = existing[locale]?.[id]
      ?? 'No locale-specific capture was taken. The qualified English capture is reused, and the page discloses that the product interface is shown in English. Where the desktop pack lacks a task label, that control remains the English string the app renders.';
  }
  if (Object.keys(reasons).length) fallbacks[locale] = reasons;
}
await writeFile(new URL('../content/screenshot-fallbacks.json', import.meta.url), `${JSON.stringify(fallbacks, null, 2)}\n`);
console.log(JSON.stringify({ retargeted, fallbackLocales: Object.keys(fallbacks).length, referenced: referenced.size }));
