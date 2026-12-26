import type { ReactNode } from 'react';
import { Document, documentMetadata } from '@/components/document';
import '../global.css';

export const metadata = documentMetadata('en');

export default function Layout({ children }: { children: ReactNode }) {
  return <Document locale="en">{children}</Document>;
}
