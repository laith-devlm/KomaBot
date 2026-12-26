'use client';

import { useEffect, useState } from 'react';
import { copy, defaultLocale, isLocale, localeDetails, localePath, locales, type Locale } from '@/lib/i18n';

export function MissingPage() {
  const [locale, setLocale] = useState<Locale>();
  useEffect(() => {
    const segment = window.location.pathname.split('/')[1];
    const preferred = isLocale(segment) ? segment : defaultLocale;
    document.documentElement.lang = preferred;
    document.documentElement.dir = localeDetails[preferred].dir;
    document.title = `${copy[preferred].notFound} · KomaBot`;
    setLocale(preferred);
    try {
      if (localStorage.getItem('komabot-docs-theme') === 'light') {
        document.documentElement.classList.replace('dark', 'light');
      }
    } catch {
      // The default theme also works when the browser blocks storage.
    }
  }, []);

  const languages = locale === undefined ? locales : [locale, ...locales.filter((other) => other !== locale)];
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-7 px-6 py-12">
      <a href={localePath(locale ?? defaultLocale, '/docs')} className="mb-2 inline-flex w-fit items-center gap-2" lang="en" dir="ltr">
        <img src="/app-icon.svg" alt="" className="size-7" />
        <span className="docs-wordmark">KomaBot</span>
      </a>
      {languages.map((language) => {
        const t = copy[language];
        const path = localePath(language, '/docs');
        const primary = locale === undefined || locale === language;
        return (
          <section key={language} lang={language} dir={localeDetails[language].dir}>
            {primary && <>
              <h1 className="mb-3 text-3xl font-semibold">{t.notFound}</h1>
              <p className="mb-3 text-fd-muted-foreground">{t.notFoundText}</p>
            </>}
            <a href={path} className="inline-flex min-h-10 items-center font-medium underline underline-offset-4">
              {primary ? t.browse : localeDetails[language].name}
            </a>
          </section>
        );
      })}
    </main>
  );
}
