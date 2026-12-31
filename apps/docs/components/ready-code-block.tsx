'use client';

import { CodeBlock } from 'fumadocs-ui/components/codeblock';
import { useEffect, useState, type ComponentProps } from 'react';

export function ReadyCodeBlock(props: ComponentProps<typeof CodeBlock>) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  return <CodeBlock {...props} Actions={({ className, children }) => (
    <div className={['empty:hidden', className].filter(Boolean).join(' ')}>
      {children && <fieldset disabled={!mounted} style={{ border: 0, margin: 0, padding: 0, minInlineSize: 0 }}>{children}</fieldset>}
    </div>
  )} />;
}
