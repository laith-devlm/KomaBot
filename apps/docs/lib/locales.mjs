const complete = 'complete';

/** @param {string} name @param {string} tag @param {'ltr' | 'rtl'} dir @param {string} ogLocale @param {string} font @param {string} analyzer @param {'complete' | 'planned' | 'preview'} status @param {string} [fallbackSuffix] */
function language(name, tag, dir, ogLocale, font, analyzer, status, fallbackSuffix) {
  return { name, tag, dir, ogLocale, font, analyzer, status, fallbackSuffix };
}

export const localeRegistry = {
  en: language('English', 'en', 'ltr', 'en_US', 'latin', 'english', complete),
  ar: language('العربية', 'ar', 'rtl', 'ar', 'arabic', 'arabic', complete),
  de: language('Deutsch', 'de', 'ltr', 'de_DE', 'latin', 'german', complete, '(auf Englisch)'),
  es: language('Español', 'es', 'ltr', 'es_ES', 'latin', 'spanish', complete, '(en inglés)'),
  fr: language('Français', 'fr', 'ltr', 'fr_FR', 'latin', 'french', complete, '(en anglais)'),
  hi: language('हिन्दी', 'hi', 'ltr', 'hi_IN', 'devanagari', 'unicode', complete, '(अंग्रेज़ी)'),
  ja: language('日本語', 'ja', 'ltr', 'ja_JP', 'japanese', 'japanese', complete, '（英語）'),
  'pt-br': language('Português (Brasil)', 'pt-BR', 'ltr', 'pt_BR', 'latin', 'portuguese', complete, '(em inglês)'),
  zh: language('简体中文', 'zh-Hans', 'ltr', 'zh_CN', 'simplified-chinese', 'chinese', complete, '（英语）'),
  'zh-tw': language('繁體中文（台灣）', 'zh-Hant', 'ltr', 'zh_TW', 'traditional-chinese', 'chinese', complete, '（英文）'),
  uk: language('Українська', 'uk', 'ltr', 'uk_UA', 'cyrillic', 'ukrainian', complete, '(англійською)'),
  vi: language('Tiếng Việt', 'vi', 'ltr', 'vi_VN', 'vietnamese', 'unicode', complete, '(tiếng Anh)'),
  tr: language('Türkçe', 'tr', 'ltr', 'tr_TR', 'latin-extended', 'turkish', complete, '(İngilizce)'),
  pl: language('Polski', 'pl', 'ltr', 'pl_PL', 'latin-extended', 'unicode', complete, '(po angielsku)'),
  ru: language('Русский', 'ru', 'ltr', 'ru_RU', 'cyrillic', 'russian', complete, '(на английском)'),
  it: language('Italiano', 'it', 'ltr', 'it_IT', 'latin', 'italian', complete, '(in inglese)'),
  ko: language('한국어', 'ko', 'ltr', 'ko_KR', 'korean', 'korean', complete, '(영어)'),
};

/** @typedef {keyof typeof localeRegistry} Locale */
/** @type {Locale} */
export const defaultLocale = 'en';
export const knownLocales = /** @type {Locale[]} */ (Object.keys(localeRegistry));
export const publishedLocales = knownLocales.filter((locale) => localeRegistry[locale].status !== 'planned');
export const completeLocales = publishedLocales.filter((locale) => localeRegistry[locale].status === 'complete');

/** @param {string} value @returns {value is Locale} */
export function isLocale(value) {
  return Object.hasOwn(localeRegistry, value);
}

/** @param {string} value @returns {value is Locale} */
export function isPublishedLocale(value) {
  return isLocale(value) && localeRegistry[value].status !== 'planned';
}

/** @param {Locale} locale @param {string} path */
export function localePath(locale, path) {
  return locale === defaultLocale ? path : `/${locale}${path}`;
}

/** @param {Locale} locale @param {string} id */
export function docsRoute(locale, id) {
  const path = id === 'index' ? '' : `/${id.replace(/\/index$/, '')}`;
  return localePath(locale, `/docs${path}`);
}

/** @param {string} path */
export function splitDocsRoute(path) {
  const segments = path.split('/');
  const key = segments[1];
  if (key === 'docs') return { locale: defaultLocale, path };
  if (segments[2] === 'docs' && isLocale(key) && key !== defaultLocale) {
    return { locale: key, path: path.slice(key.length + 1) };
  }
  return null;
}
