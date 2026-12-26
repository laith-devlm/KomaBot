import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Provider } from './provider';
import { copy, localeDetails, type Locale } from '@/lib/i18n';
import { siteUrl } from '@/lib/shared';

export function documentMetadata(locale: Locale): Metadata {
  const { siteTitle, description } = copy[locale];
  return {
    metadataBase: new URL(siteUrl),
    title: { default: siteTitle, template: `%s · ${siteTitle}` },
    description,
    icons: { icon: '/app-icon.svg' },
    robots: { index: false, follow: false },
  };
}

export function Document({ children, locale }: { children: ReactNode; locale: Locale }) {
  return (
    <html lang={locale} dir={localeDetails[locale].dir} suppressHydrationWarning>
      <body>
        <Provider locale={locale}>{children}</Provider>
      </body>
    </html>
  );
}
