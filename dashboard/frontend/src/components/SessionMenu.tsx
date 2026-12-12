'use client';

import { LogOut, UserRound } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { useToast } from '@/components/ToastProvider';
import { cn } from '@/lib/utils';

interface SessionUser {
  username: string;
  role: string;
  mfaEnabled: boolean;
}

/**
 * Shows who is signed in and offers a way out. Renders nothing when the
 * deployment is still in legacy shared-token mode, so upgrading installs see
 * no change until they create an account.
 */
export function SessionMenu({ onRole }: { onRole: (role: string) => void }) {
  const { toast, clear } = useToast();
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch('/api/v1/auth/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!active || !body) return;
        if (body.method === 'token') {
          onRole('legacy');
          return;
        }
        if (body.method !== 'session' || !body.user) return;
        setUser(body.user as SessionUser);
        onRole(body.user.role);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [onRole]);

  if (!user) return null;

  const signOut = async () => {
    setBusy(true);
    try {
      const response = await fetch('/api/v1/auth/logout', { method: 'POST' });
      if (!response.ok) throw new Error('Sign-out failed');
      clear();
      router.replace('/login');
      router.refresh();
    } catch {
      setBusy(false);
      toast('Sign-out could not be confirmed. Your session may still be active. Try signing out again.', 'error');
    }
  };

  return (
    <div className="flex items-center gap-2" data-testid="session-menu">
      <div id="session-identity" className="header-chip max-sm:hidden sm:max-w-[15rem]" title={`${user.username} (${user.role})`}>
        <UserRound className="h-3.5 w-3.5 shrink-0 text-th-text-m" aria-hidden="true" />
        <span className="max-w-[5.5rem] truncate font-medium text-th-text sm:max-w-[8rem]">{user.username}</span>
        <span className="hidden text-th-text-m sm:inline" aria-hidden="true">
          ·
        </span>
        <span className="hidden text-th-text-m sm:inline">{user.role}</span>
      </div>
      <button
        type="button"
        onClick={signOut}
        disabled={busy}
        title="Sign out"
        aria-label={busy ? 'Signing out…' : 'Sign out'}
        aria-describedby="session-identity"
        className={cn('header-chip-icon text-th-text-m transition hover:text-th-text disabled:opacity-50')}
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
