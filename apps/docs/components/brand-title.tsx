export function BrandTitle({ label }: { label: string }) {
  return (
    <span className="flex items-center gap-2">
      <img src="/app-icon.svg" alt="" aria-hidden="true" className="size-6 rounded-md" />
      <bdi className="docs-wordmark" dir="ltr">KomaBot</bdi>
      <span className="docs-brand-label rounded-full border border-fd-border px-2 py-0.5 text-xs font-medium text-fd-muted-foreground">
        {label}
      </span>
    </span>
  );
}
