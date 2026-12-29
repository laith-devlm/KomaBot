'use client';

import { useDocsLocale } from './provider';
import type { Capture } from '@/lib/screenshots';

type Props = {
  captures: Capture[];
  resolvedLocale: string;
  verification: 'fixture-ui' | 'runtime-verified';
  alt: string;
  caption?: string;
};

function CaptureSet({ captures, alt }: Pick<Props, 'captures' | 'alt'>) {
  return captures.map(({ path, theme, width, height }) => (
    <img key={theme} src={path.startsWith('/') ? path : `/${path}`} alt={alt} width={width} height={height} loading="lazy" data-capture={captures.length > 1 ? theme : undefined} />
  ));
}

export function ProductScreenshot({ captures, resolvedLocale, verification, alt, caption }: Props) {
  const { locale, copy: t } = useDocsLocale();
  return (
    <figure className="product-screenshot">
      <div className="product-screenshot-frame"><CaptureSet captures={captures} alt={alt} /></div>
      {(caption || resolvedLocale !== locale || verification === 'fixture-ui') && (
        <figcaption>
          {caption && <span>{caption} </span>}
          {resolvedLocale !== locale && <span>{t.fallbackImage} </span>}
          {verification === 'fixture-ui' && <span>{t.fixtureImage}</span>}
        </figcaption>
      )}
    </figure>
  );
}
