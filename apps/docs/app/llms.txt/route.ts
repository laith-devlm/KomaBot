import { copyFor, localeDetails, locales } from '@/lib/i18n';
import { escapeMarkdownLinkLabel } from '@/lib/markdown';
import { siteUrl } from '@/lib/shared';
import { source } from '@/lib/source';

export const revalidate = false;

export function GET() {
  const groups = locales.map((locale) => {
    const entries = source.getPages(locale).map(({ url, data }) => {
      const title = escapeMarkdownLinkLabel(data.title);
      return `- [${title}](${siteUrl}/llms.mdx${url}.md): ${data.description ?? ''}`;
    });
    return [`## ${copyFor(locale).siteTitle} (${localeDetails[locale].tag})`, ...entries].join('\n');
  });
  return new Response(['# KomaBot Docs', ...groups].join('\n\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
