import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import type { ReactNode } from 'react';
import { DocsFolder, DocsHeader, SidebarTitle } from '@/components/docs-header';
import { copyFor, type Locale } from './i18n';
import { localeRegistry, publishedLocales, splitDocsRoute } from './locales.mjs';
import { source } from './source';

const languages = publishedLocales.map((key) => {
  const { name, tag, dir, status } = localeRegistry[key];
  const paths = status === 'complete' ? null : source.getPages(key).flatMap(({ url }) => {
    const route = splitDocsRoute(url);
    return route ? [route.path] : [];
  });
  return { key, name, tag, dir, paths };
});

export function DocsShell({ children, locale }: { children: ReactNode; locale: Locale }) {
  const t = copyFor(locale);
  return (
    <>
      <a className="docs-skip" href="#doc-content">{t.skip}</a>
      <DocsLayout
        tree={source.getPageTree(locale)}
        nav={{ component: <DocsHeader locale={locale} languages={languages} /> }}
        slots={{ navTitle: SidebarTitle }}
        searchToggle={{ enabled: false }}
        themeSwitch={{ enabled: false }}
        i18n={false}
        tabs={false}
        sidebar={{
          collapsible: false,
          defaultOpenLevel: 0,
          prefetch: false,
          components: { Folder: DocsFolder },
        }}
        containerProps={{ className: 'docs-shell' }}
      >
        {children}
      </DocsLayout>
    </>
  );
}
