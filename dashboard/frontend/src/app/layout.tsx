import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { ReactNode } from 'react';

import '@/app/globals.css';
import { ThemeProvider } from '@/components/ThemeProvider';
import { ToastProvider } from '@/components/ToastProvider';
import { SWRProvider } from '@/hooks/swr-config';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_DASHBOARD_URL ?? 'http://localhost:3000'),
  title: {
    default: 'Arrakis Command Nexus',
    template: '%s | Arrakis Command Nexus',
  },
  description: 'Self-hosted control center for the Dune Awakening server fleet.',
  icons: {
    icon: [
      { url: '/favicon-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
    apple: { url: '/apple-touch-icon.png', sizes: '180x180' },
  },
  openGraph: {
    title: 'Arrakis Command Nexus',
    description: 'Self-hosted control center for the Dune Awakening server fleet.',
    type: 'website',
    images: [{ url: '/og-image.png', width: 1440, height: 900, alt: 'Arrakis Command Nexus Dashboard' }],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fdfbf7' },
    { media: '(prefers-color-scheme: dark)', color: '#11151d' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <body className="font-sans">
        <ThemeProvider>
          <ToastProvider><SWRProvider>{children}</SWRProvider></ToastProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
