import { getLLMText, source } from '@/lib/source';
import { locales } from '@/lib/i18n';

export const revalidate = false;

export async function GET() {
  const scanned = await Promise.all(locales.flatMap((locale) => source.getPages(locale)).map(getLLMText));
  return new Response(scanned.join('\n\n'));
}
