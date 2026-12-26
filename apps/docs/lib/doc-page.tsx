import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { getMDXComponents } from '@/components/mdx';
import { copy, defaultLocale, locales, type Locale } from './i18n';
import { siteUrl } from './shared';
import { source, type DocPage } from './source';

export function docAlternates(slugs: string[]) {
  const alternates = Object.fromEntries(locales.flatMap((locale) => {
    const page = source.getPage(slugs, locale);
    return page ? [[locale, `${siteUrl}${page.url}`]] : [];
  }));
  if (alternates[defaultLocale]) alternates['x-default'] = alternates[defaultLocale];
  return alternates;
}

export function renderDoc(locale: Locale, slug: string[] | undefined) {
  const page = source.getPage(slug, locale);
  if (!page) notFound();
  const MDX = page.data.body;
  const tocPopover = { render: <nav />, 'aria-label': copy[locale].outline };
  return (
    <DocsPage
      id="doc-content"
      tabIndex={-1}
      className="docs-article"
      toc={page.data.toc}
      full={page.data.full}
      tableOfContent={{ container: { role: 'navigation', 'aria-labelledby': 'toc-title' } }}
      tableOfContentPopover={{ container: tocPopover }}
    >
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody className="docs-prose">
        <MDX components={getMDXComponents(locale, { a: createRelativeLink(source, page) })} />
      </DocsBody>
    </DocsPage>
  );
}

function excerpt(page: DocPage, locale: Locale) {
  const title = page.data.title;
  const description = page.data.description ?? copy[locale].description;
  return { title, description };
}

export function docMetadata(locale: Locale, slug: string[] | undefined): Metadata {
  const page = source.getPage(slug, locale);
  if (!page) notFound();
  const { title, description } = excerpt(page, locale);
  const images = [{ url: `/social/${locale}.png`, width: 1200, height: 630, alt: copy[locale].siteTitle }];
  return {
    title, description,
    alternates: { canonical: page.url, languages: docAlternates(page.slugs) },
    openGraph: { title, description, url: page.url, type: 'article', siteName: copy[locale].siteTitle, locale: locale === 'ar' ? 'ar' : 'en_US', images },
    twitter: { card: 'summary_large_image', title, description, images },
  };
}
