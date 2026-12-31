import { cache } from 'react';
import { z } from 'zod';
import { copyFor, localeDetails, type Locale } from '@/lib/i18n';
import { gitConfig } from '@/lib/shared';

const releasesUrl = `https://github.com/${gitConfig.user}/${gitConfig.repo}/releases`;
const releaseSchema = z.object({
  tag_name: z.string().min(1),
  name: z.string().nullable(),
  published_at: z.iso.datetime(),
  draft: z.boolean(),
  prerelease: z.boolean(),
});

const getReleases = cache(async () => {
  if (process.env.DOCS_RELEASES_OFFLINE === '1') return [];
  try {
    const token = process.env.GITHUB_RELEASES_TOKEN || process.env.GITHUB_TOKEN;
    const response = await fetch(`https://api.github.com/repos/${gitConfig.user}/${gitConfig.repo}/releases?per_page=12`, {
      cache: 'force-cache',
      headers: { accept: 'application/vnd.github+json', ...(token && { authorization: `Bearer ${token}` }) },
      signal: AbortSignal.timeout(4500),
    });
    if (!response.ok) return [];
    const list = z.array(z.unknown()).parse(await response.json());
    return list.flatMap((item) => {
      const release = releaseSchema.safeParse(item);
      return release.success && !release.data.draft && !release.data.prerelease ? [release.data] : [];
    }).slice(0, 6);
  } catch {
    return [];
  }
});

export async function ReleaseChangelog({ locale }: { locale: Locale }) {
  const releases = await getReleases();
  const t = copyFor(locale);
  const date = new Intl.DateTimeFormat(localeDetails[locale].tag, { dateStyle: 'long', timeZone: 'UTC' });
  return (
    <>
      {releases.length ? (
        <ul className="docs-releases">
          {releases.map((item) => (
            <li key={item.tag_name}>
              <a href={`${releasesUrl}/tag/${encodeURIComponent(item.tag_name)}`}><bdi>{item.name || item.tag_name}</bdi></a>
              <time dateTime={item.published_at}>{date.format(new Date(item.published_at))}</time>
            </li>
          ))}
        </ul>
      ) : <p>{t.releaseFallback}</p>}
      <p><a href={releasesUrl}>{t.releases}</a></p>
    </>
  );
}
