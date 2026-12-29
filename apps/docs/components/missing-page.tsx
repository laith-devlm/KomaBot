'use client';

import { useEffect, useState } from 'react';
import { defaultLocale, isPublishedLocale, localeRegistry, localePath, publishedLocales, completeLocales, type Locale } from '@/lib/locales.mjs';
import type { DocsCopy } from '@/lib/i18n';

export type RecoveryCopy = Pick<DocsCopy, 'notFound' | 'notFoundText' | 'browse'>;

export function MissingPage({ copy }: { copy: Partial<Record<Locale, RecoveryCopy>> }) {
  const [locale, setLocale] = useState<Locale>();
  useEffect(() => {
    const segment = window.location.pathname.split('/')[1];
    const preferred = isPublishedLocale(segment) ? segment : defaultLocale;
    document.documentElement.lang = localeRegistry[preferred].tag;
    document.documentElement.dir = localeRegistry[preferred].dir;
    document.title = `${copy[preferred]?.notFound ?? '404'} · KomaBot`;
    setLocale(preferred);
    try {
      if (localStorage.getItem('komabot-docs-theme') === 'light') {
        document.documentElement.classList.replace('dark', 'light');
      }
    } catch {
      // The default theme also works when the browser blocks storage.
    }
  }, [copy]);

  const languages = locale === undefined ? publishedLocales : [locale, ...publishedLocales.filter((other) => other !== locale)];
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-7 px-6 py-12">
      <a href={localePath(locale ?? defaultLocale, '/docs')} className="mb-2 inline-flex w-fit items-center gap-2" lang="en" dir="ltr">
        <img src="/team/idle.svg" alt="" className="docs-mascot" width={32} height={32} />
        <span className="docs-wordmark">KomaBot</span>
      </a>
      {languages.map((language) => {
        const t = copy[language];
        const path = localePath(language, '/docs');
        const details = localeRegistry[language];
        const primary = locale === undefined ? completeLocales.includes(language) : locale === language;
        return (
          <section key={language} lang={details.tag} dir={details.dir}>
            {primary && t && <>
              <h1 className="mb-3 text-3xl font-semibold">{t.notFound}</h1>
              <p className="mb-3 text-fd-muted-foreground">{t.notFoundText}</p>
            </>}
            <a href={path} className="inline-flex min-h-10 items-center font-medium underline underline-offset-4">
              {primary && t ? t.browse : details.name}
            </a>
          </section>
        );
      })}
    </main>
  );
}
