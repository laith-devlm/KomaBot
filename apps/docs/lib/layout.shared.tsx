import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import type { ReactNode } from 'react';
import { DocsFolder, DocsHeader, SidebarActions, SidebarTitle } from '@/components/docs-header';
import { copyFor, type Locale } from './i18n';
import { source } from './source';

export function DocsShell({ children, locale }: { children: ReactNode; locale: Locale }) {
  const t = copyFor(locale);
  return (
    <>
      <a className="docs-skip" href="#doc-content">{t.skip}</a>
      <DocsLayout
        tree={source.getPageTree(locale)}
        nav={{ component: <DocsHeader locale={locale} /> }}
        slots={{ navTitle: SidebarTitle }}
        searchToggle={{ enabled: false }}
        themeSwitch={{ enabled: false }}
        i18n={false}
        tabs={false}
        sidebar={{
          footer: <SidebarActions locale={locale} />,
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
