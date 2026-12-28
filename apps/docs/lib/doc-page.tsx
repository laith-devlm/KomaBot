import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import { getMDXComponents } from '@/components/mdx';
import { PageActions } from '@/components/docs-header';
import { PageTools } from '@/components/page-tools';
import { editSourceUrl } from './edit-url.mjs';
import { copyFor, defaultLocale, localeDetails, locales, type Locale } from './i18n';
import { localeRegistry, publishedLocales, splitDocsRoute } from './locales.mjs';
import { siteUrl } from './shared';
import { source, type DocPage } from './source';

export function docAlternates(slugs: string[]) {
  const alternates = Object.fromEntries(locales.flatMap((locale) => {
    const page = source.getPage(slugs, locale);
    return page ? [[localeDetails[locale].tag, `${siteUrl}${page.url}`]] : [];
  }));
  if (alternates[defaultLocale]) alternates['x-default'] = alternates[defaultLocale];
  return alternates;
}

export function renderDoc(locale: Locale, slug: string[] | undefined) {
  const page = source.getPage(slug, locale);
  if (!page) notFound();
  const MDX = page.data.body;
  const outline = copyFor(locale).outline;
  const canonical = `${siteUrl}${page.url}`;
  const structuredData = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'TechArticle', '@id': `${canonical}#article`,
    mainEntityOfPage: canonical, headline: page.data.title,
    description: page.data.description ?? copyFor(locale).description,
    inLanguage: localeDetails[locale].tag,
  }).replace(/</g, '\\u003c');
  const languages = publishedLocales.map((key) => ({
    key, name: localeRegistry[key].name, tag: localeRegistry[key].tag, dir: localeRegistry[key].dir,
    paths: localeRegistry[key].status === 'complete' ? null : source.getPages(key).flatMap(({ url }) => {
      const route = splitDocsRoute(url);
      return route ? [route.path] : [];
    }),
  }));
  const RelativeLink = createRelativeLink(source, page);
  const editUrl = editSourceUrl(page.path, locale);
  const tools = <PageTools locale={locale} markdownUrl={`/llms.mdx${page.url}.md`} editUrl={editUrl} />;
  const tocPopover = { render: <nav />, 'aria-label': outline };
  const tocTrigger = { title: outline, 'data-outline-label': outline };
  return (
    <DocsPage
      id="doc-content"
      tabIndex={-1}
      className="docs-article"
      toc={page.data.toc}
      full={page.data.full}
      footer={{ children: <PageActions locale={locale} languages={languages} /> }}
      tableOfContent={{ container: { role: 'navigation', 'aria-labelledby': 'toc-title' }, footer: tools }}
      tableOfContentPopover={{ container: tocPopover, trigger: tocTrigger, footer: tools }}
    >
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structuredData }} />
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody className="docs-prose">
        <MDX components={getMDXComponents(locale, { a: (props) => {
          const target = props.href ? splitDocsRoute(props.href)?.locale : undefined;
          if (target && target !== locale) return <a {...props} hrefLang={localeDetails[target].tag} />;
          return <RelativeLink {...props} />;
        } })} />
      </DocsBody>
    </DocsPage>
  );
}

function excerpt(page: DocPage, locale: Locale) {
  const title = page.data.title;
  const description = page.data.description ?? copyFor(locale).description;
  return { title, description };
}

export function docMetadata(locale: Locale, slug: string[] | undefined): Metadata {
  const page = source.getPage(slug, locale);
  if (!page) notFound();
  const { title, description } = excerpt(page, locale);
  const { siteTitle } = copyFor(locale);
  const imageLocale = localeDetails[locale].status === 'complete' ? locale : defaultLocale;
  const images = [{ url: `/social/${imageLocale}.png`, width: 1200, height: 630, alt: copyFor(imageLocale).siteTitle }];
  return {
    title, description,
    alternates: { canonical: page.url, languages: docAlternates(page.slugs), types: { 'text/markdown': `${siteUrl}/llms.mdx${page.url}.md` } },
    openGraph: { title, description, url: page.url, type: 'article', siteName: siteTitle, locale: localeDetails[locale].ogLocale, images },
    twitter: { card: 'summary_large_image', title, description, images },
  };
}
