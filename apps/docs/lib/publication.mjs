import { defaultLocale, isLocale, localeRegistry } from './locales.mjs';

export const pilotPageIds = [
  'index', 'getting-started/index', 'getting-started/installation', 'getting-started/first-bot',
  'getting-started/quick-tour', 'getting-started/configuration', 'providers/index', 'providers/engine-setup',
  'security/index', 'security/approvals', 'troubleshooting/index', 'troubleshooting/no-reply',
];

/** @param {string} path */
export function contentIdentity(path) {
  const match = /^([a-z0-9-]+(?:\/[a-z0-9-]+)*)(?:\.([a-z0-9-]+))?\.(mdx|json)$/.exec(path);
  if (!match || (match[2] && (!isLocale(match[2]) || match[2] === defaultLocale))) return null;
  const [, id, suffix, extension] = match;
  return { id, locale: suffix && isLocale(suffix) ? suffix : defaultLocale, extension };
}

/** @param {import('./locales.mjs').Locale} locale @param {string} id */
export function permitsPublication(locale, id) {
  const { status } = localeRegistry[locale];
  return status === 'complete' || (status === 'preview' && pilotPageIds.includes(id));
}
