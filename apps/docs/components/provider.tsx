'use client';

import SearchDialog from '@/components/search';
import { localeDetails, providerFor, type Locale } from '@/lib/i18n';
import { RootProvider } from 'fumadocs-ui/provider/next';
import type { ReactNode } from 'react';

export function Provider({ children, locale }: { children: ReactNode; locale: Locale }) {
  return (
    <RootProvider
      dir={localeDetails[locale].dir}
      i18n={providerFor(locale)}
      theme={{ defaultTheme: 'dark', enableSystem: false, storageKey: 'komabot-docs-theme', disableTransitionOnChange: true, hotKey: false }}
      search={{ SearchDialog }}
    >
      {children}
    </RootProvider>
  );
}
