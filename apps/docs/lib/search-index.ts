import { create, insertMultiple, load, save, search } from '@orama/orama';
import type { SortedResult } from 'fumadocs-core/search';
import { localeRegistry, splitDocsRoute, type Locale } from './locales.mjs';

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

function segmenterFor(analyzer: string, tag: string) {
  if (analyzer === 'japanese') return new Intl.Segmenter('ja', { granularity: 'word' });
  if (analyzer === 'korean') return new Intl.Segmenter('ko', { granularity: 'word' });
  if (analyzer === 'chinese') return new Intl.Segmenter(tag, { granularity: 'word' });
  if (tag === 'hi') return new Intl.Segmenter('hi', { granularity: 'word' });
  return undefined;
}

const indexMeta = new WeakMap<object, { analyzer: string; tag: string }>();

function normalizeExact(text: string, tag: string) {
  const value = text.normalize('NFKC').normalize('NFC').toLocaleLowerCase(tag).replace(/\s+/g, ' ').trim();
  return tag === 'hi' ? value.replace(/[\u200c\u200d]/g, '') : value;
}

function foldSearch(text: string, analyzer: string, tag: string) {
  let value = text;
  if (analyzer === 'german') value = value.replaceAll('ß', 'ss');
  if (tag === 'vi') value = value.replaceAll('đ', 'd');
  if (tag === 'pl') value = value.replaceAll('ł', 'l');
  if (tag === 'hi') return value.replace(/[\u200c\u200d]/g, '');
  const stripMarks = analyzer === 'turkish' || analyzer === 'german' || analyzer === 'portuguese'
    || analyzer === 'spanish' || analyzer === 'french' || analyzer === 'italian'
    || tag === 'pl' || tag === 'vi';
  return stripMarks ? value.normalize('NFD').replace(/\p{M}/gu, '') : value;
}

function normalizeFolded(text: string, analyzer: string, tag: string) {
  return foldSearch(normalizeExact(text, tag), analyzer, tag);
}

export function createIndex(locale: Locale) {
  const { analyzer, tag } = localeRegistry[locale];
  if (analyzer === 'english' || analyzer === 'arabic') return create({ schema, language: analyzer });

  const segmenter = segmenterFor(analyzer, tag);

  function tokenize(input: string) {
    const text = normalizeFolded(input, analyzer, tag);
    const tokens = new Set<string>();
    for (const match of text.matchAll(/(?:--?|\.?\/)?[a-z0-9_]+(?:[./:-][a-z0-9_]+)*/g)) {
      if (/[./:-]/.test(match[0])) tokens.add(match[0]);
    }
    for (const word of text.match(/[\p{L}\p{N}\p{M}_]+/gu) ?? []) {
      if (segmenter && /\P{ASCII}/u.test(word)) {
        for (const part of segmenter.segment(word)) {
          if (part.isWordLike && part.segment.trim()) tokens.add(part.segment);
        }
      } else if (word) {
        tokens.add(word);
      }
    }
    return [...tokens];
  }

  const db = create({ schema, components: { tokenizer: { language: analyzer, normalizationCache: new Map(), tokenize } } });
  indexMeta.set(db, { analyzer, tag });
  return db;
}

export async function exportIndex(locale: Locale, docs: Document[]) {
  const db = createIndex(locale);
  await insertMultiple(db, docs.map(({ body, headings, ...doc }) => ({
    ...doc,
    titleKey: normalizeSearch(`${doc.title} ${splitDocsRoute(doc.url)?.path.slice('/docs'.length).replace(/[-/]/g, ' ') ?? ''}`),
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

type DocResult = SortedResult & { description: string };

export async function queryIndex(db: ReturnType<typeof createIndex>, query: string): Promise<DocResult[]> {
  const term = normalizeSearch(query).trim();
  if (!term) return [];
  const meta = indexMeta.get(db);
  const pilot = db.tokenizer.language !== 'english' && db.tokenizer.language !== 'arabic';
  const result = await search(db, {
    term,
    properties: ['titleKey', 'headings', 'body'],
    boost: { titleKey: 6, headings: 3, body: 1 },
    threshold: pilot ? 1 : 0,
    limit: pilot ? 64 : 12,
  });
  const identifier = pilot && /^(?:--[\w-]+|\.?~?\/[^\s]+|[A-Z0-9]+(?:_[A-Z0-9]+)+|[\w.-]+\.[a-z0-9]+)$/.test(term);
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exact = identifier ? new RegExp(`(?<![\\w/.-])${escaped}(?![\\w/-])`, 'iu') : null;
  const hits = exact ? result.hits.filter(({ document }) => exact.test(document.body)) : result.hits;
  if (pilot && meta) {
    const exactNeedle = normalizeExact(term, meta.tag);
    const foldedNeedle = normalizeFolded(term, meta.analyzer, meta.tag);
    const phraseScore = (doc: { title: string; headings: string; body: string }) => {
      const titleExact = normalizeExact(doc.title, meta.tag);
      const headingsExact = normalizeExact(doc.headings, meta.tag);
      const bodyExact = normalizeExact(doc.body, meta.tag);
      const titleFolded = normalizeFolded(doc.title, meta.analyzer, meta.tag);
      const headingsFolded = normalizeFolded(doc.headings, meta.analyzer, meta.tag);
      const bodyFolded = normalizeFolded(doc.body, meta.analyzer, meta.tag);
      if (exactNeedle && titleExact.includes(exactNeedle)) return 6;
      if (foldedNeedle && titleFolded.includes(foldedNeedle)) return 5;
      if (exactNeedle && headingsExact.includes(exactNeedle)) return 4;
      if (foldedNeedle && headingsFolded.includes(foldedNeedle)) return 3;
      if (exactNeedle && bodyExact.includes(exactNeedle)) return 2;
      if (foldedNeedle && bodyFolded.includes(foldedNeedle)) return 1;
      return 0;
    };
    const ranked = hits.map((hit, order) => ({ hit, order, score: phraseScore(hit.document) }));
    ranked.sort((left, right) => right.score - left.score || left.order - right.order);
    return ranked.slice(0, 12).map(({ hit: { document } }) => ({
      id: document.url, url: document.url, content: document.title, type: 'page', description: document.description,
    }));
  }
  const folded = (value: string) => value.normalize('NFKC').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
  const needle = folded(term);
  hits.sort((left, right) => Number(folded(right.document.title).includes(needle)) - Number(folded(left.document.title).includes(needle)));
  return hits.slice(0, 12).map(({ document }) => ({
    id: document.url, url: document.url, content: document.title, type: 'page', description: document.description,
  }));
}

export function searchLocale(locale: Locale) {
  return {
    deps: [locale],
    async search(query: string): Promise<DocResult[]> {
      if (!query.trim()) return [];
      return queryIndex(await getIndex(locale), query);
    },
  };
}
