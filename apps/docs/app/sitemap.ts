import type { MetadataRoute } from 'next';
import { source } from '@/lib/source';
import { siteUrl } from '@/lib/shared';
import { docAlternates } from '@/lib/doc-page';
import { locales } from '@/lib/i18n';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return locales.flatMap((locale) => source.getPages(locale).map((page) => ({
    url: `${siteUrl}${page.url}`,
    alternates: { languages: docAlternates(page.slugs) },
  })));
}
