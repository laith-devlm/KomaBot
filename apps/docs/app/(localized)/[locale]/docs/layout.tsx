import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { DocsShell } from '@/lib/layout.shared';
import { isLocale } from '@/lib/i18n';

export default async function Layout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <DocsShell locale={locale}>{children}</DocsShell>;
}
