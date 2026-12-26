import { docMetadata, renderDoc } from '@/lib/doc-page';
import { source } from '@/lib/source';

type Props = { params: Promise<{ slug?: string[] }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return source.getPages('en').map(({ slugs }) => ({ slug: slugs }));
}

export async function generateMetadata({ params }: Props) {
  return docMetadata('en', (await params).slug);
}

export default async function Page({ params }: Props) {
  return renderDoc('en', (await params).slug);
}
