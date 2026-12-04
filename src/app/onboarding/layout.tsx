'use client';

import type { ReactNode } from 'react';
import { ToastProvider } from '@/components/ui/toast';
import { AuthProvider } from '@/components/auth/auth-context';

export default function OnboardingSectionLayout({ children }: { readonly children: ReactNode }) {
  return (
    <ToastProvider>
      <AuthProvider requireAuth>{children}</AuthProvider>
    </ToastProvider>
  );
}
