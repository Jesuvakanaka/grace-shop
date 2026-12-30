'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { isHelp, runsShop } from '@/lib/access';
import { isVyra } from '@/lib/brand';
import { useBrand } from '@/components/BrandProvider';

interface User {
  id: number;
  username: string;
  fullName: string;
  role: string;
  /** ZP-1628: an owner who has to turn on the second step before anything else opens. */
  needSecondStep?: boolean;
  /** ZP-1557: somebody of Vyra, until this moment. */
  helpUntil?: string;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  /** True when signed in; false when the person's code is needed too (ZP-1647, only with several businesses). */
  login: (username: string, password: string, step?: { code: string; remember: boolean }) => Promise<boolean>;
  logout: () => Promise<void>;
  /** Asks the server again who is signed in. */
  refresh: () => Promise<void>;
  /** The owner, a manager who runs the shop for them, or Vyra's help (only with several businesses). What each may open or save is in access.ts. */
  isOwner: boolean;
  /** Only the owner: the team, the plan, marketing. */
  isTheOwner: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  login: async () => false,
  logout: async () => {},
  refresh: async () => {},
  isOwner: false,
  isTheOwner: false,
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  const checkSession = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/session');
      if (res.ok) {
        const data = await res.json();
        setUser(data.user);
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  // Initialize auth state once on mount. The setState calls happen after the async
  // fetch resolves, not synchronously. This is the standard pattern for session checks.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    checkSession();
  }, [checkSession]);

  // ZP-1552: an owner can remove somebody or change what they may do. Every new page asks again, so the menus follow and a
  // removed person sees the sign-in page. Without internet, nothing changes.
  const severalBusinesses = !isVyra(useBrand());
  const signedIn = user !== null;
  useEffect(() => {
    if (!severalBusinesses || !signedIn) return;
    let current = true;
    fetch('/api/auth/session').then(async (res) => {
      const next = res.ok ? ((await res.json()) as { user: User }).user : null;
      if (current && (next || res.status === 401)) setUser((was) => (was && next && was.role === next.role && was.fullName === next.fullName && !was.needSecondStep === !next.needSecondStep ? was : next));
    }).catch(() => {});
    return () => { current = false; };
  }, [severalBusinesses, signedIn, pathname]);

  // Redirect authenticated users away from /login (which isn't a real route)
  useEffect(() => {
    if (user && pathname === '/login') {
      router.replace('/');
    }
  }, [user, pathname, router]);

  const login = async (username: string, password: string, step?: { code: string; remember: boolean }) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, ...step }),
    });

    if (!res.ok) {
      const data = await res.json();
      if (data.needCode && !step) return false;
      throw new Error(data.error || 'Login failed');
    }

    const data = await res.json();
    setUser(data.user);
    return true;
  };

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refresh: checkSession, isOwner: runsShop(user?.role) || isHelp(user?.role), isTheOwner: user?.role === 'OWNER' }}>
      {children}
    </AuthContext.Provider>
  );
}
