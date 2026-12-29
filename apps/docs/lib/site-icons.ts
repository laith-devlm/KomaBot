import type { Metadata } from 'next';

export const siteIcons = {
  icon: [
    { url: '/icon-48.png', type: 'image/png', sizes: '48x48' },
    { url: '/favicon.svg', type: 'image/svg+xml', sizes: 'any' },
  ],
  apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
} satisfies Metadata['icons'];
