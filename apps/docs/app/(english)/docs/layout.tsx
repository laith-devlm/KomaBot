import type { ReactNode } from 'react';
import { DocsShell } from '@/lib/layout.shared';

export default function Layout({ children }: { children: ReactNode }) {
  return <DocsShell locale="en">{children}</DocsShell>;
}
