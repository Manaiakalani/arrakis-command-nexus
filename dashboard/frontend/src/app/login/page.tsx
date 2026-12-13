'use client';

import { KeyRound, Loader2, TriangleAlert } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useState } from 'react';

const MIN_PASSWORD_LENGTH = 12;

interface AuthStatus {
  authEnabled: boolean;
  setupRequired: boolean;
  mfaRequired: boolean;
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    return body?.error?.message || body?.detail || fallback;
  } catch {
    return fallback;
  }
}

function LoginForm() {
  const params = useSearchParams();
  const destination = params.get('next') || '/';
  const nextPath = destination.startsWith('/') && !destination.startsWith('//')
    && !destination.includes('\\') && !/[\x00-\x1f]/.test(destination) ? destination : '/';

  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [totp, setTotp] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/v1/auth/status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: AuthStatus) => {
        if (!active) return;
        setStatus(body);
        setNeedsTotp(Boolean(body.mfaRequired));
      })
      .catch(() => active && setError('Unable to check sign-in options. Check your connection and try again.'));
    return () => {
      active = false;
    };
  }, [attempt]);

  const isSetup = status?.setupRequired === true;

  const submit = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setError('');

      if (isSetup) {
        if (password.length < MIN_PASSWORD_LENGTH) {
          setError(`Choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
          return;
        }
        if (password !== confirm) {
          setError('The two passwords do not match.');
          return;
        }
      }

      setBusy(true);
      try {
        if (isSetup) {
          const res = await fetch('/api/v1/auth/setup', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: username.trim(), password }),
          });
          if (!res.ok) {
            setError(await readError(res, 'Could not create the account.'));
            return;
          }
        }

        const res = await fetch('/api/v1/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: username.trim(),
            password,
            totp: totp.trim() || undefined,
          }),
        });

        if (!res.ok) {
          if (res.headers.get('X-MFA-Required')) setNeedsTotp(true);
          setError(await readError(res, 'Sign-in failed.'));
          return;
        }

        // Full reload so server components re-render with the new session.
        window.location.assign(nextPath);
      } catch {
        setError('Could not reach the dashboard API.');
      } finally {
        setBusy(false);
      }
    },
    [confirm, isSetup, nextPath, password, totp, username],
  );

  return (
    <main className="dark flex min-h-screen items-center justify-center bg-th-bg px-4 py-10">
      <div className="glass-panel grid w-full max-w-4xl overflow-hidden md:grid-cols-2">
        <div className="flex flex-col justify-between bg-[url('/arrakis-horizon.svg')] bg-bottom-right bg-no-repeat bg-size-[auto_9rem] p-6 pb-40 max-md:bg-size-[100%_auto] max-md:pb-[30%] md:bg-size-[auto_15rem] md:p-10 md:pb-64">
          <div className="flex flex-wrap items-center gap-4">
            <span aria-hidden="true" className="size-14 shrink-0 bg-[url(/arrakis-worm.svg)] bg-contain" />
            <h1 className="text-3xl font-semibold tracking-tight text-th-text md:text-4xl">Arrakis<br />Command Nexus</h1>
          </div>
        </div>
        <div className="bg-th-bg-s p-6 md:p-10">
          <h2 className="text-2xl font-semibold text-th-text">{isSetup ? 'Create administrator' : 'Sign in'}</h2>
          <p className="mb-6 mt-2 text-sm text-th-text-m">{isSetup ? 'Set up the first administrator account.' : 'Use your server administrator credentials.'}</p>
        <form
          onSubmit={submit}
          className="space-y-5"
        >
          {isSetup && (
            <div className="flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <p>
                This dashboard currently has no sign-in accounts, so anyone who can reach it has full control. Creating
                an account switches on authentication for everyone.
              </p>
            </div>
          )}

          <div>
            <label htmlFor="username" className="mb-1.5 block text-sm font-medium text-th-text-s">
              Username
            </label>
            <input
              id="username"
              name="username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="dune-input"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-th-text-s">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete={isSetup ? 'new-password' : 'current-password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="dune-input"
            />
            {isSetup && (
              <p className="mt-1.5 text-xs text-th-text-m">At least {MIN_PASSWORD_LENGTH} characters.</p>
            )}
          </div>

          {isSetup && (
            <div>
              <label htmlFor="confirm" className="mb-1.5 block text-sm font-medium text-th-text-s">
                Confirm password
              </label>
              <input
                id="confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className="dune-input"
              />
            </div>
          )}

          {needsTotp && !isSetup && (
            <div>
              <label htmlFor="totp" className="mb-1.5 block text-sm font-medium text-th-text-s">
                Authentication code
              </label>
              <input
                id="totp"
                name="totp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="000000"
                value={totp}
                onChange={(e) => setTotp(e.target.value.replace(/\D/g, ''))}
                className="dune-input font-mono tracking-[0.3em]"
              />
              <p className="mt-1.5 text-xs text-th-text-m">From your authenticator app.</p>
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">
              {error}
              {!status && <button type="button" className="dune-button-muted mt-3 block" onClick={() => {
                setError('');
                setAttempt(current => current + 1);
              }}>Try again</button>}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || status === null}
            className="dune-button w-full gap-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <KeyRound className="h-4 w-4" aria-hidden="true" />
            )}
            {busy ? 'Signing in…' : !status && !error ? 'Checking sign-in options…' : isSetup ? 'Create account and sign in' : 'Sign in'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-th-text-m">
          Locked out? Contact your server owner for help recovering access.
        </p>
        </div>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="dark min-h-screen bg-th-bg" />}>
      <LoginForm />
    </Suspense>
  );
}
