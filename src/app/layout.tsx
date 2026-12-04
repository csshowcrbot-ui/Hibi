import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Hibi 日々商務助手',
    template: '%s | Hibi 日々商務助手',
  },
  description: '專為台灣微商與團購主打造的免登入開團下單、AI 文案助手與末五碼智慧對帳工具。',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  themeColor: '#ffffff',
};

interface RootLayoutProps {
  readonly children: ReactNode;
}

export default function RootLayout({ children }: RootLayoutProps) {
  return (
    <html lang="zh-Hant">
      <body className="min-h-screen bg-stone-50 text-stone-900 antialiased selection:bg-amber-100 selection:text-stone-900">
        {children}
      </body>
    </html>
  );
}
