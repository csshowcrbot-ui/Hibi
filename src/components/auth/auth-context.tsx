'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { AuthenticatedUserDto, LoginRequest } from '@contracts/types/api';
import {
  apiClient,
  clearAccessToken,
  getAccessToken,
  registerUnauthorizedListener,
  silentRefreshAccessToken,
} from '@/lib/api-client';
import { useToast } from '@/components/ui/toast';

interface AuthContextValue {
  user: AuthenticatedUserDto | null;
  isHydrating: boolean;
  isAuthenticated: boolean;
  login: (payload: LoginRequest) => Promise<AuthenticatedUserDto>;
  logout: () => Promise<void>;
  setUser: (user: AuthenticatedUserDto | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * 自 JWT Payload 解碼非敏感 Claim（僅供重整頁面後恢復 UI 角色狀態，不含任何 PII）
 */
function decodeUserFromJwt(token: string): AuthenticatedUserDto | null {
  try {
    const parts = token.split('.');
    const payloadSegment = parts[1];
    if (!payloadSegment) return null;
    const base64 = payloadSegment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = JSON.parse(atob(padded)) as Record<string, unknown>;
    const id = typeof json.sub === 'string' ? json.sub : typeof json.userId === 'string' ? json.userId : null;
    const role = json.role;
    if (!id || (role !== 'MERCHANT_OWNER' && role !== 'MERCHANT_STAFF' && role !== 'SYS_ADMIN')) {
      return null;
    }
    return {
      id,
      role,
      tenantId: typeof json.tenantId === 'string' ? json.tenantId : null,
      emailVerified: json.emailVerified !== false,
      onboardingCompleted: json.onboardingCompleted !== false,
    };
  } catch {
    return null;
  }
}

export function AuthProvider({
  children,
  requireAuth = false,
}: {
  readonly children: ReactNode;
  readonly requireAuth?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { showToast } = useToast();
  const [user, setUser] = useState<AuthenticatedUserDto | null>(() => {
    const token = getAccessToken();
    return token ? decodeUserFromJwt(token) : null;
  });
  const [isHydrating, setIsHydrating] = useState<boolean>(() => !getAccessToken());

  useEffect(() => {
    let active = true;

    registerUnauthorizedListener(() => {
      if (!active) return;
      clearAccessToken();
      setUser(null);
      if (requireAuth) {
        showToast({
          variant: 'warning',
          title: '登入已逾時，請重新登入',
        });
        const target = pathname ? `/auth/login?returnUrl=${encodeURIComponent(pathname)}` : '/auth/login';
        router.replace(target);
      }
    });

    const hydrate = async () => {
      if (getAccessToken()) {
        setIsHydrating(false);
        return;
      }
      const token = await silentRefreshAccessToken();
      if (!active) return;
      if (token) {
        setUser(decodeUserFromJwt(token));
      } else if (requireAuth) {
        const target = pathname ? `/auth/login?returnUrl=${encodeURIComponent(pathname)}` : '/auth/login';
        router.replace(target);
      }
      setIsHydrating(false);
    };

    void hydrate();

    return () => {
      active = false;
      registerUnauthorizedListener(null);
    };
  }, [pathname, requireAuth, router, showToast]);

  const login = useCallback(async (payload: LoginRequest): Promise<AuthenticatedUserDto> => {
    const res = await apiClient.auth.login(payload);
    setUser(res.data.user);
    return res.data.user;
  }, []);

  const logout = useCallback(async () => {
    await apiClient.auth.logout();
    setUser(null);
    showToast({ variant: 'info', title: '已安全登出' });
    router.replace('/auth/login');
  }, [router, showToast]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isHydrating,
      isAuthenticated: Boolean(user || getAccessToken()),
      login,
      logout,
      setUser,
    }),
    [user, isHydrating, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth 必須在 AuthProvider 內使用');
  }
  return ctx;
}
