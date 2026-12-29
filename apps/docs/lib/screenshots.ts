import { readFileSync } from 'node:fs';
import { cache } from 'react';
import { z } from 'zod';
import { defaultLocale, type Locale } from './locales.mjs';
import fallbackInventory from '../content/screenshot-fallbacks.json';

const captureSchema = z.object({
  path: z.string().regex(/^\/?screenshots\/(?:[\w.-]+\/)*[\w.-]+\.(?:webp|png|jpe?g)$/),
  locale: z.string(),
  theme: z.enum(['dark', 'light', 'os-default']),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  productRevision: z.string().regex(/^[0-9a-f]{40}$/),
});
const manifestSchema = z.object({
  scenarios: z.record(z.string(), z.object({
    priority: z.enum(['P0', 'P1', 'P2']),
    method: z.enum(['renderer-fixture', 'native-electron', 'native-os']),
    verification: z.enum(['fixture-ui', 'runtime-verified']),
    exception: z.string().optional(),
    captures: z.array(captureSchema).min(1),
  })),
});

export type Capture = z.infer<typeof captureSchema>;
const readManifest = cache(() => manifestSchema.parse(JSON.parse(readFileSync('public/screenshots/manifest.json', 'utf8'))));

export function screenshotFor(id: string, locale: Locale) {
  const scenario = readManifest().scenarios[id];
  if (!scenario) throw new Error(`Unknown documentation screenshot: ${id}`);
  const fallbacks: Partial<Record<Locale, Record<string, string>>> = fallbackInventory;
  const hasLocal = scenario.captures.some((capture) => capture.locale === locale);
  if (!hasLocal && !fallbacks[locale]?.[id]) throw new Error(`Screenshot ${id} has no approved ${locale} fallback`);
  const resolvedLocale = hasLocal ? locale : defaultLocale;
  const local = scenario.captures.filter((capture) => capture.locale === resolvedLocale);
  if (!local.length) throw new Error(`Screenshot ${id} has no ${locale} or fallback capture`);
  return { captures: local, resolvedLocale, verification: scenario.verification };
}
