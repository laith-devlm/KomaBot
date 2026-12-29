import type { Metadata } from 'next';
import { MissingPage } from '@/components/missing-page';
import { copyFor, locales } from '@/lib/i18n';
import { siteIcons } from '@/lib/site-icons';
import './global.css';

export const metadata: Metadata = {
  title: '404 · KomaBot',
  icons: siteIcons,
  robots: { index: false, follow: false },
};

export default function GlobalNotFound() {
  const copy = Object.fromEntries(locales.map((locale) => {
    const { notFound, notFoundText, browse } = copyFor(locale);
    return [locale, { notFound, notFoundText, browse }];
  }));
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body><MissingPage copy={copy} /></body>
    </html>
  );
}
