import { loader } from 'fumadocs-core/source';
import { lucideIconsPlugin } from 'fumadocs-core/source/lucide-icons';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { defineDocs } from 'fumadocs-mdx/macro';
import { z } from 'zod';
import { copyFor, i18n } from './i18n';
import { readableMarkdown } from './markdown';
import { localeRegistry, publishedLocales, splitDocsRoute } from './locales.mjs';
import { contentIdentity, permitsPublication } from './publication.mjs';
import { docsRoute, gitConfig } from './shared';

const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    schema: pageSchema.extend({ publication: z.enum(['public', 'draft', 'gated']).default('draft') }),
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
  meta: {
    schema: metaSchema,
  },
});

const { files } = docs.toFumadocsSource();
export const source = loader({
  baseUrl: docsRoute,
  i18n,
  source: {
    files: files.filter((file) => {
      const entry = contentIdentity(file.path);
      return entry && publishedLocales.includes(entry.locale) &&
        (file.type === 'meta' || (file.data.publication === 'public' && permitsPublication(entry.locale, entry.id)));
    }),
  },
  plugins: [lucideIconsPlugin()],
});

export type DocPage = (typeof source)['$inferPage'];
export const publication = publishedLocales.flatMap((locale) => source.getPages(locale).map((page) => ({ locale, page })));
export const pageByUrl = new Map(publication.map(({ page }) => [page.url, page]));

export async function getLLMText(page: DocPage) {
  const processed = await page.data.getText('processed');
  const locale = splitDocsRoute(page.url)?.locale;
  if (!locale) throw new Error(`Invalid published docs URL: ${page.url}`);
  const readable = readableMarkdown(processed, copyFor(locale).releases, `https://github.com/${gitConfig.user}/${gitConfig.repo}/releases`);
  return `# ${page.data.title} (${page.url})\n\nLanguage: ${localeRegistry[locale].tag}\n\n${readable}`;
}
