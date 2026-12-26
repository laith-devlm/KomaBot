'use client';

import { useId, useRef } from 'react';
import { Expand, X } from 'lucide-react';
import { copy, type Locale } from '@/lib/i18n';
import type { Capture } from '@/lib/screenshots';

type Props = {
  captures: Capture[];
  locale: Locale;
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

export function ProductScreenshot({ captures, locale, resolvedLocale, verification, alt, caption }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = useId();
  const t = copy[locale];
  const name = `${t.zoom}: ${alt}`;
  return (
    <figure className="product-screenshot">
      <button type="button" ref={trigger} className="product-screenshot-trigger" aria-label={name} onClick={() => dialog.current?.showModal()}>
        <CaptureSet captures={captures} alt={alt} />
        <span className="product-screenshot-expand" aria-hidden="true"><Expand /></span>
      </button>
      {(caption || resolvedLocale !== locale || verification === 'fixture-ui') && (
        <figcaption>
          {caption && <span>{caption} </span>}
          {resolvedLocale !== locale && <span>{t.fallbackImage} </span>}
          {verification === 'fixture-ui' && <span>{t.fixtureImage}</span>}
        </figcaption>
      )}
      <dialog className="product-screenshot-dialog" ref={dialog} aria-labelledby={label} onClose={() => trigger.current?.focus()}>
        <header>
          <span id={label}>{alt}</span>
          <form method="dialog"><button className="docs-control" aria-label={t.close} autoFocus><X aria-hidden="true" /></button></form>
        </header>
        <div className="product-screenshot-detail" tabIndex={0} aria-label={alt}>
          <CaptureSet captures={captures} alt={alt} />
        </div>
      </dialog>
    </figure>
  );
}
