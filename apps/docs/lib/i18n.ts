import { defineI18n } from 'fumadocs-core/i18n';
import { i18nProvider, uiTranslations } from 'fumadocs-ui/i18n';

import { defaultLocale, localeRegistry, publishedLocales } from './locales.mjs';
import de from './copy/de.json';
import es from './copy/es.json';
import fr from './copy/fr.json';
import hi from './copy/hi.json';
import it from './copy/it.json';
import ja from './copy/ja.json';
import ko from './copy/ko.json';
import pl from './copy/pl.json';
import ptBR from './copy/pt-br.json';
import ru from './copy/ru.json';
import tr from './copy/tr.json';
import uk from './copy/uk.json';
import vi from './copy/vi.json';
import zh from './copy/zh.json';
import zhTW from './copy/zh-tw.json';
import type { Locale } from './locales.mjs';

export { defaultLocale, isPublishedLocale as isLocale, localePath, localeRegistry as localeDetails, publishedLocales as locales } from './locales.mjs';
export type { Locale } from './locales.mjs';
export const i18n = defineI18n({
  languages: publishedLocales,
  defaultLanguage: defaultLocale,
  hideLocale: 'default-locale',
  parser: 'dot',
  fallbackLanguage: null,
});

const dictionaries = {
  en: {
    siteTitle: 'KomaBot Docs', docs: 'Docs', description: 'Learn to set up and use KomaBot, configure AI, and run your own workspace.',
    skip: 'Skip to content', site: 'Website', download: 'Download', github: 'KomaBot on GitHub', links: 'KomaBot links',
    search: 'Search docs', searchClear: 'Clear search', searchPrompt: 'Search by topic, command, or setting.', searching: 'Searching…', noResults: 'No results found', searchError: 'Search could not load. Browse the sidebar or reload this page to try again.',
    menu: 'Open documentation navigation', theme: 'Switch theme', day: 'Daylight', night: 'Midnight',
    outline: 'On this page', codeExample: 'Code example', table: 'Table',
    zoom: 'Enlarge screenshot', zoomFull: 'Actual size', zoomFit: 'Fit image', close: 'Close', fallbackImage: 'Product interface shown in English.',
    fixtureImage: 'Captured with a disposable workspace and sample data.',
    releases: 'View releases on GitHub', releaseFallback: 'Release details are unavailable in this build. See GitHub for the latest releases and download files.',
    notFound: 'Page not found', notFoundText: 'This page may have moved. Start at the documentation overview or use search to find a topic.',
    browse: 'Browse documentation', language: 'Documentation language', overviewFallback: 'Overview only',
  },
  ar: {
    siteTitle: 'توثيق KomaBot', docs: 'التوثيق', description: 'تعرّف على إعداد KomaBot واستخدامه، وضبط الذكاء الاصطناعي، وتشغيل مساحة عملك.',
    skip: 'تخطَّ إلى المحتوى', site: 'الموقع', download: 'التنزيل', github: 'KomaBot على GitHub', links: 'روابط KomaBot',
    search: 'ابحث في التوثيق', searchClear: 'امسح البحث', searchPrompt: 'ابحث عن موضوع أو أمر أو إعداد.', searching: 'جارٍ البحث…', noResults: 'لا توجد نتائج مطابقة', searchError: 'تعذّر تحميل البحث. تصفّح القائمة الجانبية أو أعد تحميل الصفحة للمحاولة مجددًا.',
    menu: 'افتح قائمة التوثيق', theme: 'تغيير المظهر', day: 'ضوء النهار', night: 'منتصف الليل',
    outline: 'في هذه الصفحة', codeExample: 'مثال برمجي', table: 'جدول',
    zoom: 'كبّر لقطة الشاشة', zoomFull: 'الحجم الأصلي', zoomFit: 'ملاءمة الصورة', close: 'إغلاق', fallbackImage: 'واجهة المنتج معروضة بالإنجليزية.',
    fixtureImage: 'التُقطت باستخدام مساحة عمل مؤقتة وبيانات نموذجية.',
    releases: 'اعرض الإصدارات على GitHub', releaseFallback: 'تفاصيل الإصدارات غير متوفرة في هذه البنية. راجع GitHub لأحدث الإصدارات وملفات التنزيل.',
    notFound: 'الصفحة غير موجودة', notFoundText: 'قد تكون الصفحة قد نُقلت. ابدأ من نظرة عامة على التوثيق أو استخدم البحث.',
    browse: 'تصفّح التوثيق', language: 'لغة التوثيق', overviewFallback: 'نظرة عامة فقط',
  },
  de, es, fr, hi, it, ja, ko, pl, 'pt-br': ptBR, ru, tr, uk, vi, zh, 'zh-tw': zhTW,
};

export type DocsCopy = typeof dictionaries.en;
export function copyFor(locale: Locale): DocsCopy {
  if (!Object.hasOwn(dictionaries, locale)) throw new Error(`Missing docs copy for ${locale}`);
  return dictionaries[locale as keyof typeof dictionaries];
}

type WidgetCopy = {
  previous: string; next: string; noHeadings: string; copyCode: string; copiedCode: string;
  copyHeading: string; copyAccordion: string;
};

function widgets(locale: Locale, text: WidgetCopy) {
  const t = copyFor(locale);
  return {
    displayName: localeRegistry[locale].name,
    'Close Search(search dialog)(aria-label)': t.close,
    'Copied Text(code block)(aria-label)': text.copiedCode,
    'Copy Anchor Link(heading anchor)(aria-label)': text.copyHeading,
    'Copy Link(accordion)(aria-label)': text.copyAccordion,
    'Copy Text(code block)(aria-label)': text.copyCode,
    'Next Page(pagination)': text.next,
    'No Headings(table of contents)': text.noHeadings,
    'On this page(table of contents)': t.outline,
    'Open Search(search trigger)(aria-label)': t.search,
    'Previous Page(pagination)': text.previous,
    'Search(search dialog)': t.search,
    'Search(search trigger)': t.search,
  };
}

const translations = i18n.translations().extend(uiTranslations()).add({
  de: widgets('de', {
    previous: 'Vorherige Seite', next: 'Nächste Seite', noHeadings: 'Keine Überschriften', copyCode: 'Code kopieren',
    copiedCode: 'Code kopiert', copyHeading: 'Link zur Überschrift kopieren', copyAccordion: 'Link kopieren',
  }),
  ja: widgets('ja', {
    previous: '前のページ', next: '次のページ', noHeadings: '見出しはありません', copyCode: 'コードをコピー',
    copiedCode: 'コードをコピーしました', copyHeading: '見出しへのリンクをコピー', copyAccordion: 'リンクをコピー',
  }),
  'pt-br': widgets('pt-br', {
    previous: 'Página anterior', next: 'Próxima página', noHeadings: 'Sem seções', copyCode: 'Copiar código',
    copiedCode: 'Código copiado', copyHeading: 'Copiar link da seção', copyAccordion: 'Copiar link',
  }),
  es: widgets('es', {
    previous: 'Página anterior', next: 'Página siguiente', noHeadings: 'No hay títulos', copyCode: 'Copiar código',
    copiedCode: 'Código copiado', copyHeading: 'Copiar enlace del título', copyAccordion: 'Copiar enlace',
  }),
  fr: widgets('fr', {
    previous: 'Page précédente', next: 'Page suivante', noHeadings: 'Aucun titre', copyCode: 'Copier le code',
    copiedCode: 'Code copié', copyHeading: 'Copier le lien du titre', copyAccordion: 'Copier le lien',
  }),
  it: widgets('it', {
    previous: 'Pagina precedente', next: 'Pagina successiva', noHeadings: 'Nessun titolo', copyCode: 'Copia il codice',
    copiedCode: 'Codice copiato', copyHeading: 'Copia il link del titolo', copyAccordion: 'Copia il link',
  }),
  pl: widgets('pl', {
    previous: 'Poprzednia strona', next: 'Następna strona', noHeadings: 'Brak nagłówków', copyCode: 'Kopiuj kod',
    copiedCode: 'Skopiowano kod', copyHeading: 'Kopiuj link do nagłówka', copyAccordion: 'Kopiuj link',
  }),
  tr: widgets('tr', {
    previous: 'Önceki sayfa', next: 'Sonraki sayfa', noHeadings: 'Başlık yok', copyCode: 'Kodu kopyala',
    copiedCode: 'Kod kopyalandı', copyHeading: 'Başlık bağlantısını kopyala', copyAccordion: 'Bağlantıyı kopyala',
  }),
  vi: widgets('vi', {
    previous: 'Trang trước', next: 'Trang sau', noHeadings: 'Không có tiêu đề', copyCode: 'Sao chép mã',
    copiedCode: 'Đã sao chép mã', copyHeading: 'Sao chép liên kết tiêu đề', copyAccordion: 'Sao chép liên kết',
  }),
  hi: widgets('hi', {
    previous: 'पिछला पृष्ठ', next: 'अगला पृष्ठ', noHeadings: 'कोई शीर्षक नहीं', copyCode: 'कोड कॉपी करें',
    copiedCode: 'कोड कॉपी हो गया', copyHeading: 'शीर्षक की लिंक कॉपी करें', copyAccordion: 'लिंक कॉपी करें',
  }),
  uk: widgets('uk', {
    previous: 'Попередня сторінка', next: 'Наступна сторінка', noHeadings: 'Немає заголовків', copyCode: 'Копіювати код',
    copiedCode: 'Код скопійовано', copyHeading: 'Копіювати посилання на заголовок', copyAccordion: 'Копіювати посилання',
  }),
  ru: widgets('ru', {
    previous: 'Предыдущая страница', next: 'Следующая страница', noHeadings: 'Нет заголовков', copyCode: 'Копировать код',
    copiedCode: 'Код скопирован', copyHeading: 'Копировать ссылку на заголовок', copyAccordion: 'Копировать ссылку',
  }),
  zh: widgets('zh', {
    previous: '上一页', next: '下一页', noHeadings: '没有标题', copyCode: '复制代码',
    copiedCode: '已复制代码', copyHeading: '复制标题链接', copyAccordion: '复制链接',
  }),
  'zh-tw': widgets('zh-tw', {
    previous: '上一頁', next: '下一頁', noHeadings: '沒有標題', copyCode: '複製程式碼',
    copiedCode: '已複製程式碼', copyHeading: '複製標題連結', copyAccordion: '複製連結',
  }),
  ko: widgets('ko', {
    previous: '이전 페이지', next: '다음 페이지', noHeadings: '제목 없음', copyCode: '코드 복사',
    copiedCode: '코드를 복사했습니다', copyHeading: '제목 링크 복사', copyAccordion: '링크 복사',
  }),
  en: { displayName: 'English', 'Search(search trigger)': dictionaries.en.search },
  ar: {
    displayName: 'العربية',
    'Back to Home(404 not found page)': 'العودة إلى البداية',
    'Choose a language(language switcher)': 'اختر اللغة',
    'Choose a language(language switcher)(aria-label)': 'اختر اللغة',
    'Close Search(search dialog)(aria-label)': 'إغلاق البحث',
    'Close Sidebar(aria-label)': 'أغلق القائمة الجانبية',
    'Close Sidebar(sidebar)(aria-label)': 'أغلق القائمة الجانبية',
    'Collapse Sidebar(sidebar)(aria-label)': 'اطوِ القائمة الجانبية',
    'Copied Text(code block)(aria-label)': 'تم النسخ',
    'Copy Anchor Link(heading anchor)(aria-label)': 'انسخ رابط العنوان',
    'Copy Link(accordion)(aria-label)': 'انسخ الرابط',
    'Copy Text(code block)(aria-label)': 'انسخ النص',
    'Dark(theme switcher)(aria-label)': 'داكن',
    'Default(type table)': 'القيمة الافتراضية',
    'Edit on GitHub(edit page)': 'عدّل على GitHub',
    'Hide Sidebar(sidebar)': 'أخفِ القائمة الجانبية',
    'Last updated on(page footer)': 'آخر تحديث في',
    'Next Page(pagination)': 'الصفحة التالية',
    'No Headings(table of contents)': 'لا توجد عناوين',
    'No results found(search dialog)': 'لا توجد نتائج مطابقة',
    'On this page(table of contents)': 'في هذه الصفحة',
    'Open Search(search trigger)(aria-label)': 'افتح البحث',
    'Open Sidebar(aria-label)': 'افتح القائمة الجانبية',
    'Open Sidebar(sidebar)(aria-label)': 'افتح القائمة الجانبية',
    'Page Not Found(404 not found page)': 'الصفحة غير موجودة',
    'Previous Page(pagination)': 'الصفحة السابقة',
    'Search(search dialog)': dictionaries.ar.search,
    'Search(search trigger)': dictionaries.ar.search,
    'Show Sidebar(sidebar)': 'أظهر القائمة الجانبية',
    'Table of Contents(inline table of contents)': 'المحتويات',
    'Toggle Menu(home layout header)(aria-label)': 'بدّل القائمة',
    'Toggle Theme(theme switcher)(aria-label)': 'بدّل المظهر',
  },
});

export const providerFor = (locale: Locale) => i18nProvider(translations, locale);
