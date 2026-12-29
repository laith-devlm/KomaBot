import type { MetadataRoute } from 'next';
import { publication } from '@/lib/source';
import { siteUrl } from '@/lib/shared';
import { docAlternates } from '@/lib/doc-page';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return publication.map(({ page }) => ({
    url: `${siteUrl}${page.url}`,
    alternates: { languages: docAlternates(page.slugs) },
  }));
}
