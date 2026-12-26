import { create, insertMultiple, load, save, search } from '@orama/orama';
import type { SortedResult } from 'fumadocs-core/search';
import type { Locale } from './i18n';

const schema = {
  url: 'string', title: 'string', description: 'string', titleKey: 'string', headings: 'string', body: 'string',
} as const;

type Document = { url: string; title: string; description: string; headings: string; body: string };

export function normalizeSearch(text: string) {
  return text.normalize('NFKC')
    .replace(/[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0));
}

export function createIndex(locale: Locale) {
  return create({ schema, language: locale === 'ar' ? 'arabic' : 'english' });
}

export async function exportIndex(locale: Locale, docs: Document[]) {
  const db = createIndex(locale);
  await insertMultiple(db, docs.map(({ body, headings, ...doc }) => ({
    ...doc,
    titleKey: normalizeSearch(`${doc.title} ${doc.url.replace(/^\/(?:ar\/)?docs/, '').replace(/[-/]/g, ' ')}`),
    headings: normalizeSearch(headings),
    body: normalizeSearch(`${doc.description}\n${body}`),
  })));
  return { urls: docs.map((doc) => doc.url), index: save(db) };
}

type ExportedIndex = Awaited<ReturnType<typeof exportIndex>>;
const cache = new Map<Locale, Promise<ReturnType<typeof createIndex>>>();

function getIndex(locale: Locale) {
  const cached = cache.get(locale);
  if (cached) return cached;
  const promise = (async () => {
    const response = await fetch(`/api/search/${locale}.json`);
    if (!response.ok) throw new Error('Search index unavailable');
    const { index } = await response.json() as ExportedIndex;
    const db = createIndex(locale);
    load(db, index);
    return db;
  })().catch((error: unknown) => {
    cache.delete(locale);
    throw error;
  });
  cache.set(locale, promise);
  return promise;
}

export function searchLocale(locale: Locale) {
  return {
    deps: [locale],
    async search(query: string): Promise<SortedResult[]> {
      const term = normalizeSearch(query).trim();
      if (!term) return [];
      const result = await search(await getIndex(locale), {
        term,
        properties: ['titleKey', 'headings', 'body'],
        boost: { titleKey: 6, headings: 3, body: 1 },
        threshold: 0,
        limit: 12,
      });
      return result.hits.map(({ document }) => ({
        id: document.url, url: document.url, content: document.title, type: 'page',
      }));
    },
  };
}
