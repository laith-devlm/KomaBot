import { defineI18n } from 'fumadocs-core/i18n';
import { i18nProvider, uiTranslations } from 'fumadocs-ui/i18n';

export const localeDetails = {
  en: { name: 'English', dir: 'ltr' },
  ar: { name: 'العربية', dir: 'rtl' },
} as const;

export type Locale = keyof typeof localeDetails;
export const defaultLocale: Locale = 'en';
export const locales = Object.keys(localeDetails) as Locale[];
export const isLocale = (value: string): value is Locale => Object.hasOwn(localeDetails, value);
export const i18n = defineI18n({
  languages: locales,
  defaultLanguage: defaultLocale,
  hideLocale: 'default-locale',
  parser: 'dot',
  fallbackLanguage: null,
});

export function localePath(locale: Locale, path: string) {
  return locale === defaultLocale ? path : `/${locale}${path}`;
}

export const copy = {
  en: {
    siteTitle: 'KomaBot Docs', docs: 'Docs', description: 'Learn to set up and use KomaBot, configure AI, and run your own workspace.',
    skip: 'Skip to content', site: 'Website', download: 'Download', github: 'KomaBot on GitHub', links: 'KomaBot links',
    search: 'Search docs', searchPrompt: 'Search by topic, command, or setting.', searching: 'Searching…', noResults: 'No results found', searchError: 'Search could not load. Browse the sidebar or reload this page to try again.',
    menu: 'Open documentation navigation', theme: 'Switch theme', day: 'Daylight', night: 'Midnight',
    outline: 'On this page', codeExample: 'Code example', table: 'Table',
    zoom: 'Enlarge screenshot', close: 'Close', fallbackImage: 'Product interface shown in English.',
    fixtureImage: 'Captured with a disposable workspace and sample data.',
    releases: 'View releases on GitHub', releaseFallback: 'Release details are unavailable in this build. See GitHub for the latest releases and download files.',
    notFound: 'Page not found', notFoundText: 'This page may have moved. Start at the documentation overview or use search to find a topic.',
    browse: 'Browse documentation',
  },
  ar: {
    siteTitle: 'توثيق KomaBot', docs: 'التوثيق', description: 'تعرّف على إعداد KomaBot واستخدامه، وضبط الذكاء الاصطناعي، وتشغيل مساحة عملك.',
    skip: 'تخطَّ إلى المحتوى', site: 'الموقع', download: 'التنزيل', github: 'KomaBot على GitHub', links: 'روابط KomaBot',
    search: 'ابحث في التوثيق', searchPrompt: 'ابحث عن موضوع أو أمر أو إعداد.', searching: 'جارٍ البحث…', noResults: 'لا توجد نتائج مطابقة', searchError: 'تعذّر تحميل البحث. تصفّح القائمة الجانبية أو أعد تحميل الصفحة للمحاولة مجددًا.',
    menu: 'افتح قائمة التوثيق', theme: 'تغيير المظهر', day: 'ضوء النهار', night: 'منتصف الليل',
    outline: 'في هذه الصفحة', codeExample: 'مثال برمجي', table: 'جدول',
    zoom: 'كبّر لقطة الشاشة', close: 'إغلاق', fallbackImage: 'واجهة المنتج معروضة بالإنجليزية.',
    fixtureImage: 'التُقطت باستخدام مساحة عمل مؤقتة وبيانات نموذجية.',
    releases: 'اعرض الإصدارات على GitHub', releaseFallback: 'تفاصيل الإصدارات غير متوفرة في هذه البنية. راجع GitHub لأحدث الإصدارات وملفات التنزيل.',
    notFound: 'الصفحة غير موجودة', notFoundText: 'قد تكون الصفحة قد نُقلت. ابدأ من نظرة عامة على التوثيق أو استخدم البحث.',
    browse: 'تصفّح التوثيق',
  },
} satisfies Record<Locale, Record<string, string>>;

const translations = i18n.translations().extend(uiTranslations()).add({
  en: { displayName: 'English', 'Search(search trigger)': copy.en.search },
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
    'Search(search dialog)': copy.ar.search,
    'Search(search trigger)': copy.ar.search,
    'Show Sidebar(sidebar)': 'أظهر القائمة الجانبية',
    'Table of Contents(inline table of contents)': 'المحتويات',
    'Toggle Menu(home layout header)(aria-label)': 'بدّل القائمة',
    'Toggle Theme(theme switcher)(aria-label)': 'بدّل المظهر',
  },
});

export const providerFor = (locale: Locale) => i18nProvider(translations, locale);
