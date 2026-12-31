'use client';

import SearchDialog from '@/components/search';
import type { DocsCopy, providerFor } from '@/lib/i18n';
import { localeRegistry, type Locale } from '@/lib/locales.mjs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { createContext, useContext, type ReactNode } from 'react';

const DocsLocale = createContext<{ locale: Locale; copy: DocsCopy } | null>(null);

export function useDocsLocale() {
  const value = useContext(DocsLocale);
  if (!value) throw new Error('Missing documentation locale provider');
  return value;
}

export function Provider({ children, locale, copy, i18n }: {
  children: ReactNode; locale: Locale; copy: DocsCopy; i18n: ReturnType<typeof providerFor>;
}) {
  return (
    <DocsLocale.Provider value={{ locale, copy }}>
      <RootProvider
        dir={localeRegistry[locale].dir}
        i18n={i18n}
        theme={{ defaultTheme: 'dark', enableSystem: false, storageKey: 'komabot-docs-theme', disableTransitionOnChange: true, hotKey: false }}
        search={{ SearchDialog }}
      >
        {children}
      </RootProvider>
    </DocsLocale.Provider>
  );
}
