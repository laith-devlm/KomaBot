import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Provider } from './provider';
import { copyFor, localeDetails, providerFor, type Locale } from '@/lib/i18n';
import { siteUrl } from '@/lib/shared';
import { siteIcons } from '@/lib/site-icons';

export function documentMetadata(locale: Locale): Metadata {
  const { siteTitle, description } = copyFor(locale);
  return {
    metadataBase: new URL(siteUrl),
    title: { default: siteTitle, template: `%s · ${siteTitle}` },
    description,
    icons: siteIcons,
    robots: { index: false, follow: false },
  };
}

export function Document({ children, locale }: { children: ReactNode; locale: Locale }) {
  return (
    <html lang={localeDetails[locale].tag} dir={localeDetails[locale].dir} suppressHydrationWarning>
      <body>
        <Provider locale={locale} copy={copyFor(locale)} i18n={providerFor(locale)}>{children}</Provider>
      </body>
    </html>
  );
}
