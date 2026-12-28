import { getLLMText, publication } from '@/lib/source';

export const revalidate = false;

export async function GET() {
  const scanned = await Promise.all(publication.map(({ page }) => getLLMText(page)));
  return new Response(scanned.join('\n\n'));
}
