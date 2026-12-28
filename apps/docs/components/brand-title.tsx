import { WordmarkSvg } from './wordmark-svg';

export function BrandTitle({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-2">
      <span className="sr-only">KomaBot</span>
      <WordmarkSvg className="docs-wordmark" />
      <span className="docs-brand-label rounded-full border border-fd-border px-2 py-0.5 text-xs font-medium text-fd-muted-foreground">{label}</span>
    </span>
  );
}
