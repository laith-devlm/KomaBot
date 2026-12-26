import { notFound } from 'next/navigation';
import { docMetadata, renderDoc } from '@/lib/doc-page';
import { isLocale } from '@/lib/i18n';
import { source } from '@/lib/source';

type Props = { params: Promise<{ locale: string; slug?: string[] }> };

export const dynamicParams = false;

export function generateStaticParams({ params }: { params: { locale: string } }) {
  return source.getPages(params.locale).map(({ slugs }) => ({ slug: slugs }));
}

export async function generateMetadata({ params }: Props) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  return docMetadata(locale, slug);
}

export default async function Page({ params }: Props) {
  const { locale, slug } = await params;
  if (!isLocale(locale)) notFound();
  return renderDoc(locale, slug);
}
