'use client';

import { Download, Globe, Languages, Moon, PanelLeft, Sun, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useTreePath } from 'fumadocs-ui/contexts/tree';
import * as sidebarParts from 'fumadocs-ui/components/sidebar/base';
import { createPageTreeRenderer, type SidebarPageTreeComponents } from 'fumadocs-ui/components/sidebar/page-tree';
import { FullSearchTrigger, SearchTrigger } from 'fumadocs-ui/layouts/shared/slots/search-trigger';
import { useTheme } from 'fumadocs-ui/provider/base';
import { BrandTitle } from './brand-title';
import { useDocsLocale } from './provider';
import { localePath, splitDocsRoute, type Locale } from '@/lib/locales.mjs';
import { docsRoute, gitConfig } from '@/lib/shared';

const MobilePageTree = createPageTreeRenderer(sidebarParts);

export const DocsFolder: SidebarPageTreeComponents['Folder'] = ({ item, children }) => {
  const pathname = usePathname();
  const active = useTreePath().includes(item);
  const current = pathname === item.index?.url;
  return (
    <sidebarParts.SidebarFolder active={active} defaultOpen={item.defaultOpen} collapsible={item.collapsible}>
      <div className="docs-folder-row">
        {item.index ? (
          <sidebarParts.SidebarItem href={item.index.url} external={item.index.external} active={current}
            aria-current={current ? 'page' : undefined} icon={item.icon}>
            {item.name}
          </sidebarParts.SidebarItem>
        ) : <span className="docs-folder-label">{item.icon}{item.name}</span>}
        {item.collapsible !== false && (
          <sidebarParts.SidebarFolderTrigger><span className="sr-only">{item.name}</span></sidebarParts.SidebarFolderTrigger>
        )}
      </div>
      <sidebarParts.SidebarFolderContent className="docs-folder-contents">{children}</sidebarParts.SidebarFolderContent>
    </sidebarParts.SidebarFolder>
  );
};

export function SidebarTitle() {
  return null;
}

type LanguageOption = { key: Locale; name: string; tag: string; dir: 'ltr' | 'rtl'; paths: string[] | null };

function LanguageSwitcher({ locale, languages, path }: { locale: Locale; languages: LanguageOption[]; path: string }) {
  const { copy: t } = useDocsLocale();
  const chooser = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  const alternate = languages.find(({ key }) => key !== locale);
  if (languages.length === 2 && alternate) {
    return <a className="docs-control docs-language" href={localePath(alternate.key, path)}
      lang={alternate.tag} hrefLang={alternate.tag} dir={alternate.dir}>{alternate.name}</a>;
  }
  return <>
    <button className="docs-control docs-language" type="button" ref={trigger} aria-haspopup="dialog"
      aria-label={t.language} aria-expanded={open} onClick={() => { chooser.current?.showModal(); setOpen(true); }}><Languages aria-hidden="true" /><span className="docs-tooltip">{t.language}</span></button>
    <dialog ref={chooser} className="docs-language-dialog" aria-labelledby={title} onClose={() => { setOpen(false); trigger.current?.focus(); }}>
      <div className="docs-navigation-title">
        <span id={title}>{t.language}</span>
        <form method="dialog"><button type="submit" className="docs-control" aria-label={t.close} autoFocus><X aria-hidden="true" /></button></form>
      </div>
      <ul>
        {languages.map(({ key, name, tag, dir, paths }) => {
          const hasPage = paths === null || paths.includes(path);
          return <li key={key}>
            <a className="docs-language-option" href={localePath(key, hasPage ? path : docsRoute)} hrefLang={tag}
              aria-current={key === locale ? 'page' : undefined}>
              <bdi lang={tag} dir={dir}>{name}</bdi>
              {!hasPage && <small>{t.overviewFallback}</small>}
            </a>
          </li>;
        })}
      </ul>
    </dialog>
  </>;
}

function ExternalLinks({ locale }: { locale: Locale }) {
  const { copy: t } = useDocsLocale();
  const website = `https://komabot.com${localePath(locale, '/')}`;
  return <>
    <a className="docs-control docs-icon-control" href={website} aria-label={t.site}><Globe aria-hidden="true" /><span className="docs-tooltip">{t.site}</span></a>
    <a className="docs-control docs-icon-control" href={`https://github.com/${gitConfig.user}/${gitConfig.repo}`} aria-label={t.github}><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" /></svg><span className="docs-tooltip">{t.github}</span></a>
  </>;
}

export function SidebarActions({ locale }: { locale: Locale }) {
  const { copy: t } = useDocsLocale();
  return <nav className="docs-sidebar-actions" aria-label={t.links}><ExternalLinks locale={locale} /></nav>;
}

export function PageActions({ locale, languages }: { locale: Locale; languages: LanguageOption[] }) {
  const { copy: t } = useDocsLocale();
  const pathname = usePathname();
  const { setTheme } = useTheme();
  const path = splitDocsRoute(pathname)?.path ?? docsRoute;
  return <footer className="docs-page-actions">
    <ExternalLinks locale={locale} />
    <span className="docs-sidebar-spacer" />
    <button type="button" className="docs-control docs-icon-control docs-day" onClick={() => setTheme('light')} aria-label={`${t.theme}: ${t.day}`}><Sun aria-hidden="true" /><span className="docs-tooltip">{t.day}</span></button>
    <button type="button" className="docs-control docs-icon-control docs-night" onClick={() => setTheme('dark')} aria-label={`${t.theme}: ${t.night}`}><Moon aria-hidden="true" /><span className="docs-tooltip">{t.night}</span></button>
    <LanguageSwitcher locale={locale} languages={languages} path={path} />
  </footer>;
}

export function DocsHeader({ locale }: { locale: Locale }) {
  const { copy: t } = useDocsLocale();
  const navigation = useRef<HTMLDialogElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const title = useId();
  const website = `https://komabot.com${localePath(locale, '/')}`;
  const links = <>
    <a className="docs-control" href={`${website}download/`}><Download aria-hidden="true" />{t.download}</a>
  </>;
  return (
    <header className="docs-header">
      <button type="button" ref={menu} className="docs-control docs-menu" aria-label={t.menu}
        aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => { navigation.current?.showModal(); setMenuOpen(true); }}>
        <PanelLeft aria-hidden="true" className="rtl:-scale-x-100" />
      </button>
      <dialog ref={navigation} className="docs-navigation-dialog" aria-labelledby={title} onClose={() => { setMenuOpen(false); menu.current?.focus(); }}>
        <div className="docs-navigation-title">
          <span id={title}>{t.docs}</span>
          <form method="dialog"><button className="docs-control" aria-label={t.close} autoFocus><X aria-hidden="true" /></button></form>
        </div>
        <nav className="docs-navigation-tree" aria-label={t.docs} onClick={(event) => {
          const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
          if (!modified && event.target instanceof Element && event.target.closest('a[href]')) {
            navigation.current?.close();
          }
        }}>
          <MobilePageTree Folder={DocsFolder} />
        </nav>
        <div className="docs-drawer-links">{links}</div>
        <SidebarActions locale={locale} />
      </dialog>
      <a href={localePath(locale, docsRoute)} className="docs-brand">
        <BrandTitle label={t.docs} />
      </a>
      <div className="docs-header-actions">
        <div className="docs-search-full"><FullSearchTrigger /></div>
        <div className="docs-search-small"><SearchTrigger /></div>
        <div className="docs-external">{links}</div>
      </div>
    </header>
  );
}
