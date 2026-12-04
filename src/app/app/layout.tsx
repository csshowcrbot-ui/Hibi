'use client';

import type { ReactNode } from 'react';
import { ToastProvider } from '@/components/ui/toast';
import { AuthProvider } from '@/components/auth/auth-context';
import { MerchantShell } from '@/components/layout/merchant-shell';

export default function AppSectionLayout({ children }: { readonly children: ReactNode }) {
  return (
    <ToastProvider>
      <AuthProvider requireAuth>
        <MerchantShell>{children}</MerchantShell>
      </AuthProvider>
    </ToastProvider>
  );
}
