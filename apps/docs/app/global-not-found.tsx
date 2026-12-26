import type { Metadata } from 'next';
import { MissingPage } from '@/components/missing-page';
import './global.css';

export const metadata: Metadata = {
  title: '404 · KomaBot',
  robots: { index: false, follow: false },
};

export default function GlobalNotFound() {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body><MissingPage /></body>
    </html>
  );
}
