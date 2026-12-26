import { loader } from 'fumadocs-core/source';
import { lucideIconsPlugin } from 'fumadocs-core/source/lucide-icons';
import { metaSchema, pageSchema } from 'fumadocs-core/source/schema';
import { defineDocs } from 'fumadocs-mdx/macro';
import { z } from 'zod';
import { i18n } from './i18n';
import { docsRoute } from './shared';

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
  source: { files: files.filter((file) => file.type === 'meta' || file.data.publication === 'public') },
  plugins: [lucideIconsPlugin()],
});

export type DocPage = (typeof source)['$inferPage'];

export async function getLLMText(page: DocPage) {
  const processed = await page.data.getText('processed');
  return `# ${page.data.title} (${page.url})\n\n${processed}`;
}
