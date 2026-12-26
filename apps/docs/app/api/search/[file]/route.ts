import { notFound } from 'next/navigation';
import { isLocale, locales } from '@/lib/i18n';
import { exportIndex } from '@/lib/search-index';
import { source } from '@/lib/source';

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
  return locales.map((locale) => ({ file: `${locale}.json` }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const locale = file.slice(0, -5);
  if (!file.endsWith('.json') || !isLocale(locale)) notFound();
  const pages = await Promise.all(source.getPages(locale).map(async ({ url, data }) => ({
    url,
    title: data.title,
    description: data.description ?? '',
    headings: data.toc.map(({ title }) => typeof title === 'string' ? title : '').join('\n'),
    body: await data.getText('processed'),
  })));
  return Response.json(await exportIndex(locale, pages));
}
