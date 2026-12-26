import { notFound } from 'next/navigation';
import { locales } from '@/lib/i18n';
import { getLLMText, source } from '@/lib/source';

export const dynamic = 'force-static';
export const dynamicParams = false;

const pages = () => locales.flatMap((locale) => source.getPages(locale));

export function generateStaticParams() {
  return pages().map(({ url }) => ({ path: `${url.slice(1)}.md`.split('/') }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const url = `/${path.join('/')}`;
  const page = pages().find((entry) => `${entry.url}.md` === url);
  if (!page) notFound();
  return new Response(await getLLMText(page), { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
}
