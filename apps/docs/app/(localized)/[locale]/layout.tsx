import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { Document, documentMetadata } from '@/components/document';
import { defaultLocale, isLocale, locales } from '@/lib/i18n';
import '../../global.css';

type Params = Promise<{ locale: string }>;

function localized(locale: string) {
  if (!isLocale(locale) || locale === defaultLocale) notFound();
  return locale;
}

export const dynamicParams = false;

export function generateStaticParams() {
  return locales.filter((locale) => locale !== defaultLocale).map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Params }) {
  return documentMetadata(localized((await params).locale));
}

export default async function Layout({ children, params }: { children: ReactNode; params: Params }) {
  return <Document locale={localized((await params).locale)}>{children}</Document>;
}
