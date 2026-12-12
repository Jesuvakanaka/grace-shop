'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useRouter, usePathname } from 'next/navigation';

/** Multi-store: a store the signed-in person works in, with their role there. */
export interface UserStore {
  key: string;
  name: string;
  status: string;
  role?: string;
  /** Not the main store: catalogue, stock and marketing only (src/lib/store-features.ts). */
  catalogOnly?: boolean;
}

interface User {
  id: number;
  username: string;
  fullName: string;
  /** The role in the store this sign-in is for. */
  role: string;
  /** May create and pause stores (the Stores screen). */
  platformAdmin?: boolean;
  /** The store this sign-in is for. */
  store?: UserStore;
  /** Every store the person works in (the store switcher). */
  stores?: UserStore[];
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  switchStore: (key: string) => Promise<void>;
  isOwner: boolean;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  loading: true,
  login: async () => {},
  logout: async () => {},
  switchStore: async () => {},
  isOwner: false,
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

  // Redirect authenticated users away from /login (which isn't a real route)
  useEffect(() => {
    if (user && pathname === '/login') {
      router.replace('/');
    }
  }, [user, pathname, router]);

  const login = async (username: string, password: string) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });

    if (!res.ok) {
      const data = await res.json();
      throw new Error(data.error || 'Login failed');
    }

    // The session read gives the store and the switcher list as well as the person.
    await checkSession();
  };

  /** Move the sign-in to another store, then start the back office afresh so nothing of the last store stays on screen. */
  const switchStore = async (key: string) => {
    const res = await fetch('/api/auth/switch-store', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ store: key }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Could not switch store');
    }
    window.location.assign('/');
  };

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, switchStore, isOwner: user?.role === 'OWNER' }}>
      {children}
    </AuthContext.Provider>
  );
}
