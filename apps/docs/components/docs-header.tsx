'use client';

import { Download, Moon, PanelLeft, Sun, X } from 'lucide-react';
import { useId, useRef } from 'react';
import { usePathname } from 'next/navigation';
import * as sidebarParts from 'fumadocs-ui/components/sidebar/base';
import { createPageTreeRenderer } from 'fumadocs-ui/components/sidebar/page-tree';
import { FullSearchTrigger, SearchTrigger } from 'fumadocs-ui/layouts/shared/slots/search-trigger';
import { useTheme } from 'fumadocs-ui/provider/base';
import { BrandTitle } from './brand-title';
import { copy, localeDetails, localePath, type Locale } from '@/lib/i18n';
import { docsRoute, gitConfig } from '@/lib/shared';

const MobilePageTree = createPageTreeRenderer(sidebarParts);

export function SidebarTitle() {
  return null;
}

export function DocsHeader({ locale }: { locale: Locale }) {
  const t = copy[locale];
  const pathname = usePathname();
  const { setTheme } = useTheme();
  const navigation = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const title = useId();
  const destination: Locale = locale === 'ar' ? 'en' : 'ar';
  const basePath = locale === 'en' ? pathname : pathname.slice(`/${locale}`.length);
  const website = `https://komabot.com${locale === 'en' ? '' : `/${locale}`}/`;
  const links = <>
    <a className="docs-control" href={website}>{t.site}</a>
    <a className="docs-control" href={`${website}download/`}><Download aria-hidden="true" />{t.download}</a>
    <a className="docs-control" href={`https://github.com/${gitConfig.user}/${gitConfig.repo}`} aria-label={t.github}>GitHub</a>
  </>;
  return (
    <header className="docs-header">
      <button type="button" ref={menu} className="docs-control docs-menu" aria-label={t.menu}
        aria-haspopup="dialog" onClick={() => navigation.current?.showModal()}>
        <PanelLeft aria-hidden="true" className="rtl:-scale-x-100" />
      </button>
      <dialog ref={navigation} className="docs-navigation-dialog" aria-labelledby={title} onClose={() => menu.current?.focus()}>
        <div className="docs-navigation-title">
          <span id={title}>{t.docs}</span>
          <form method="dialog"><button className="docs-control" aria-label={t.close} autoFocus><X aria-hidden="true" /></button></form>
        </div>
        <nav className="docs-navigation-tree" aria-label={t.docs} onClick={(event) => {
          if (!event.defaultPrevented && event.target instanceof Element && event.target.closest('a[href]')) {
            navigation.current?.close();
          }
        }}>
          <MobilePageTree />
        </nav>
        <nav className="docs-drawer-links" aria-label={t.links}>{links}</nav>
      </dialog>
      <a href={localePath(locale, docsRoute)} className="docs-brand">
        <BrandTitle label={t.docs} />
      </a>
      <div className="docs-header-actions">
        <div className="docs-search-full"><FullSearchTrigger /></div>
        <div className="docs-search-small"><SearchTrigger /></div>
        <a className="docs-control docs-language" href={localePath(destination, basePath)} lang={destination} hrefLang={destination} dir={localeDetails[destination].dir}>
          {localeDetails[destination].name}
        </a>
        <button type="button" className="docs-control docs-day" onClick={() => setTheme('light')} aria-label={`${t.theme}: ${t.day}`} title={t.day}>
          <Sun aria-hidden="true" />
        </button>
        <button type="button" className="docs-control docs-night" onClick={() => setTheme('dark')} aria-label={`${t.theme}: ${t.night}`} title={t.night}>
          <Moon aria-hidden="true" />
        </button>
        <nav className="docs-external" aria-label={t.links}>{links}</nav>
      </div>
    </header>
  );
}
