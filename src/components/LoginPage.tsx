'use client';

import { isVyra } from '@/lib/brand';
import { LoginBrand } from '@/components/ShopBrand';
import { useBrand } from '@/components/BrandProvider';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/AuthProvider';
import { STOREFRONT_PREFIX } from '@/lib/host-routing';
import { SITE_ROUTES, sitePath } from '@/lib/storefront/paths';
import { LiveMessage } from '@/components/LiveMessage';

export function LoginPage() {
  const { login } = useAuth();
  const brand = useBrand();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // ZP-1647: the second step, for people who turned it on.
  const [step, setStep] = useState<{ code: string; remember: boolean } | null>(null);
  const [isSetup, setIsSetup] = useState(false);
  const [fullName, setFullName] = useState('');
  // Whether first-time setup is allowed on this server.
  const [setupAllowed, setSetupAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/auth/setup')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`status ${res.status}`))))
      .then((data: { setupAllowed?: boolean }) => {
        if (cancelled) return;
        setSetupAllowed(data.setupAllowed !== false);
      })
      .catch(() => {
        // Unknown: keep the old behaviour (link shown; the server still guards setup).
        if (!cancelled) setSetupAllowed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (!(await login(username, password, step ?? undefined))) setStep({ code: '', remember: false });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, fullName }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Setup failed');
      }
      await login(username, password);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-brand-cream px-4 py-10">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <h1 className="sr-only">{isVyra(brand) ? 'VYRA – Wear Different' : brand.name}</h1>
          <LoginBrand />
          <p className="mt-5 text-xs font-medium uppercase tracking-[0.22em] text-slate-600">Stock, Cash &amp; Credit</p>
        </div>

        <div className="card">
          <h2 className="text-3xl text-slate-900 mb-6">
            {isSetup ? 'First Time Setup' : step ? 'Your code' : 'Sign In'}
          </h2>

          <form onSubmit={isSetup ? handleSetup : handleLogin} className="space-y-4">
            {isSetup && (
              <div>
                <label htmlFor="signup-full-name" className="label">Full Name</label>
                <input id="signup-full-name"
                  type="text"
                  className="input"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  required
                />
              </div>
            )}

            {step ? (
              <>
                <p className="text-sm text-slate-600">Open the code app on your phone and type the 6 numbers for {brand.name}.</p>
                <div>
                  <label htmlFor="login-code" className="label">Code</label>
                  <input id="login-code"
                    className="input"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={14}
                    value={step.code}
                    onChange={(e) => setStep({ ...step, code: e.target.value })}
                    required
                    autoFocus
                    data-testid="login-code"
                  />
                  <p className="m-0 mt-1.5 text-xs text-slate-500">No phone? Type one of your spare codes. No spare codes? A helper asks the owner for a new link, the owner asks Vyra.</p>
                </div>
                <label className="flex min-h-11 items-center gap-3 text-sm text-slate-700">
                  <input type="checkbox" className="h-5 w-5" checked={step.remember} onChange={(e) => setStep({ ...step, remember: e.target.checked })} data-testid="login-remember" />
                  This is my own phone or computer. Do not ask here for 30 days.
                </label>
              </>
            ) : (
              <>
            <div>
              <label htmlFor="login-username" className="label">Username</label>
              <input id="login-username"
                type="text"
                className="input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                required
                autoFocus
                data-testid="login-username"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="label">Password</label>
              <input id="login-password"
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                required
                data-testid="login-password"
              />
            </div>
              </>
            )}

            <LiveMessage tone="error" className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm">{error}</LiveMessage>

            <button
              type="submit"
              disabled={loading}
              className="btn btn-primary w-full"
              data-testid="login-submit"
            >
              {loading ? (isSetup ? 'Setting up...' : 'Signing in...') : isSetup ? 'Create Account & Sign In' : 'Sign In'}
            </button>
          </form>

          {step && <button type="button" className="link-btn mt-2 min-h-11 w-full" onClick={() => { setStep(null); setPassword(''); setError(''); }}>Back</button>}

          {/* Hidden when the server disables first-time setup (production without ALLOW_SETUP=true). */}
          {(setupAllowed || isSetup) && !step && (
            <div className="mt-4 pt-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setIsSetup(!isSetup);
                  setError('');
                }}
                className="max-lg:min-h-11 text-sm text-slate-500 hover:text-brand-olive-700 transition-colors"
              >
                {isSetup ? '← Back to Sign In' : 'First time? Set up admin account →'}
              </button>
            </div>
          )}
        </div>

        {/* The admin host serves the storefront under /site. */}
        <p className="mt-6 text-center">
          <a
            href={sitePath(STOREFRONT_PREFIX, SITE_ROUTES.home)}
            className="tap text-sm font-medium text-slate-600 underline underline-offset-4 hover:text-brand-olive-700 transition-colors"
            data-testid="login-site-link"
          >
            Visit the {brand.name} website →
          </a>
        </p>
      </div>
    </div>
  );
}
