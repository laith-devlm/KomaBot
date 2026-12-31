import defaultMdxComponents from 'fumadocs-ui/mdx';
import { Accordions, Accordion } from 'fumadocs-ui/components/accordion';
import { Callout } from 'fumadocs-ui/components/callout';
import { Card, Cards } from 'fumadocs-ui/components/card';
import { CodeBlock, Pre } from 'fumadocs-ui/components/codeblock';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import type { MDXComponents } from 'mdx/types';
import { isValidElement, type ComponentProps, type ReactNode } from 'react';
import { ProductScreenshot } from './product-screenshot';
import { ReadyCodeBlock } from './ready-code-block';
import { ReleaseChangelog } from './release-changelog';
import { copyFor, type Locale } from '@/lib/i18n';
import { screenshotFor } from '@/lib/screenshots';

function codeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(codeText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return codeText(node.props.children);
  return '';
}

export function getMDXComponents(locale: Locale, components?: MDXComponents) {
  const t = copyFor(locale);
  return {
    ...defaultMdxComponents,
    Accordion, Accordions, Card, Cards, Step, Steps, Tab, Tabs,
    table: (props: ComponentProps<'table'>) => (
      <div className="docs-table relative overflow-auto prose-no-margin my-6" role="region" aria-label={t.table} tabIndex={0}>
        <table {...props} />
      </div>
    ),
    pre: ({ children, ...props }: ComponentProps<typeof CodeBlock>) => {
      const line = codeText(children).trim().split('\n')[0].slice(0, 80);
      const label = [t.codeExample, props.title || line].filter(Boolean).join(' · ');
      return (
        <ReadyCodeBlock {...props} title={props.title || t.codeExample}
          className={['docs-code', props.className].filter(Boolean).join(' ')} viewportProps={{ 'aria-label': label }}>
          <Pre>{children}</Pre>
        </ReadyCodeBlock>
      );
    },
    Callout: ({ className, ...props }: ComponentProps<typeof Callout>) => (
      <Callout {...props} className={['docs-callout', className].filter(Boolean).join(' ')} />
    ),
    AvailabilityBadge: ({ label }: { label: string }) => <span className="docs-badge">{label}</span>,
    ProductScreenshot: ({ id, alt, caption }: { id: string; alt: string; caption?: string }) => (
      <ProductScreenshot {...screenshotFor(id, locale)} alt={alt} caption={caption} />
    ),
    ReleaseChangelog: () => <ReleaseChangelog locale={locale} />,
    ...components,
  } satisfies MDXComponents;
}
