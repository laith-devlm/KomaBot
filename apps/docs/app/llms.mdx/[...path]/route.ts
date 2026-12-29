import { notFound } from 'next/navigation';
import { getLLMText, pageByUrl, publication } from '@/lib/source';

export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
  return publication.map(({ page }) => ({ path: `${page.url.slice(1)}.md`.split('/') }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const url = `/${path.join('/')}`;
  const page = url.endsWith('.md') ? pageByUrl.get(url.slice(0, -3)) : undefined;
  if (!page) notFound();
  return new Response(await getLLMText(page), { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
}
