'use client';

import { Menu, Signal } from 'lucide-react';
import { ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import useSWR from 'swr';

import { BrowserPerformance } from './BrowserPerformance';
import { Sidebar } from '@/components/Sidebar';
import { Role } from './RoleAccess';
import { ActivityCenter } from './ActivityCenter';
import { SessionMenu } from '@/components/SessionMenu';
import { ThemeToggle } from '@/components/ThemeToggle';
import { useDashboardSSE } from '@/hooks/useDashboardSSE';
import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';
import { asDisplayHealth, healthDotClass, healthLabel, healthPillClass } from '@/lib/health';
import type { DashboardOverview } from '@/lib/types';
import { cn } from '@/lib/utils';

const SIDEBAR_KEY = 'arrakis-sidebar-collapsed';
const SIDEBAR_EVENT = 'arrakis-sidebar';

function subscribeSidebar(onStoreChange: () => void) {
  window.addEventListener('storage', onStoreChange);
  window.addEventListener(SIDEBAR_EVENT, onStoreChange);
  return () => {
    window.removeEventListener('storage', onStoreChange);
    window.removeEventListener(SIDEBAR_EVENT, onStoreChange);
  };
}

function readSidebarCollapsed() {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSidebarCollapsed(next: boolean) {
  try {
    window.localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0');
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event(SIDEBAR_EVENT));
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const collapsed = useSyncExternalStore(subscribeSidebar, readSidebarCollapsed, () => false);
  const [role, setRole] = useState("pending");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const sseOpenRef = useRef(false);
  const { data: overview, error: overviewError, isValidating, mutate: overviewMutate } = useSWR(
    'api/overview',
    () => apiClient.getOverview(),
    // Keep a reconciliation timer alive even when SSE is open. A zero
    // interval stops SWR scheduling and ref changes cannot restart it.
    {
      refreshInterval: () => (sseOpenRef.current ? 60_000 : 30_000),
      onSuccess: () => setLastSync(new Date()),
    },
  );
  const { data: version } = useApiSWR('api/version', () => apiClient.getVersion(), { refreshInterval: 60_000 });
  const { data: appearance } = useSWR('api/settings/appearance', () => apiClient.getSettingsSection('appearance'));
  const mainRef = useRef<HTMLDivElement>(null);

  const handleSSEUpdate = useCallback(
    (patch: Partial<DashboardOverview>) => {
      void overviewMutate((prev) => {
        if (!prev) return prev;
        const next = { ...prev };
        if (patch.status) next.status = { ...prev.status, ...patch.status };
        if (patch.maps) next.maps = patch.maps;
        if (patch.metrics) next.metrics = { ...prev.metrics, ...patch.metrics };
        if (patch.readiness) next.readiness = patch.readiness;
        return next;
      }, { revalidate: false });
    },
    [overviewMutate],
  );

  const { sseStatus } = useDashboardSSE({
    enabled: !!overview,
    onUpdate: handleSSEUpdate,
  });
  useEffect(() => {
    sseOpenRef.current = sseStatus === 'open';
  }, [sseStatus]);

  const toggleSidebar = useCallback(() => {
    writeSidebarCollapsed(!readSidebarCollapsed());
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        if (window.matchMedia('(min-width: 64rem)').matches) writeSidebarCollapsed(false);
        else setMobileOpen(true);
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const field = document.getElementById('page-finder') as HTMLInputElement | null;
          field?.focus();
          field?.select();
        }));
        return;
      }
      if (event.key !== '[' || document.querySelector('dialog[open]') || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      event.preventDefault();
      toggleSidebar();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleSidebar]);

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const sidebarCloseRef = useRef<HTMLButtonElement>(null);

  const closeMobile = useCallback(() => {
    mainRef.current?.removeAttribute('inert');
    setMobileOpen(false);
    requestAnimationFrame(() => menuButtonRef.current?.focus());
  }, []);

  const openMobile = useCallback(() => {
    setMobileOpen(true);
  }, []);

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    if (mobileOpen) {
      el.setAttribute('inert', '');
      requestAnimationFrame(() => sidebarCloseRef.current?.focus());
    } else {
      el.removeAttribute('inert');
    }
  }, [mobileOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMobile();
    };
    const desktop = window.matchMedia('(min-width: 64rem)');
    const onResize = () => {
      if (desktop.matches) {
        setMobileOpen(false);
        mainRef.current?.removeAttribute('inert');
        mainRef.current?.querySelector('main')?.focus({ preventScroll: true });
      }
    };
    desktop.addEventListener('change', onResize);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', handler);
    return () => {
      desktop.removeEventListener('change', onResize);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handler);
    };
  }, [mobileOpen, closeMobile]);

  const clusterHealth = asDisplayHealth(overviewError ? undefined : overview?.status.status);
  const liveLabel = overviewError ? 'Refresh failed' : sseStatus === 'open' ? 'Live' : sseStatus === 'connecting' ? 'Connecting…' : 'Polling';
  const liveTone = overviewError ? 'text-th-accent-danger' :
    sseStatus === 'open'
      ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : sseStatus === 'connecting'
        ? 'border-amber-500/20 bg-amber-500/10 text-amber-800 dark:text-amber-200'
        : 'border-th-border/80 bg-th-surface-s/70 text-th-text-s';

  return (
    <div data-accent={String(appearance?.accentColor ?? 'amber')} className="relative min-h-screen bg-th-bg-s text-th-text">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[70] focus:rounded-xl focus:bg-th-surface focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-th-text focus:shadow-lg"
      >
        Skip to content
      </a>
      <div className="relative flex min-h-screen">
        <Sidebar
          collapsed={collapsed}
          mobileOpen={mobileOpen}
          onClose={closeMobile}
          onToggle={toggleSidebar}
          version={version}
          closeRef={sidebarCloseRef}
        />
        <div ref={mainRef} data-shell-main="" data-compact={appearance?.compactMode === true} className={cn('flex min-h-screen min-w-0 max-w-full flex-1 flex-col overflow-x-clip', collapsed ? 'lg:ml-[4.5rem]' : 'lg:ml-[17rem]')}>
          <header className="sticky top-0 z-30 max-w-full border-b border-th-border-m bg-th-bg px-gutter pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:py-3 sm:pt-[max(0.75rem,env(safe-area-inset-top))] xl:flex xl:items-center xl:gap-5">
            <div className="flex min-w-0 items-center gap-2 sm:gap-3 xl:contents">
              <button
                ref={menuButtonRef}
                type="button"
                className="dune-button-muted h-11 w-11 shrink-0 px-0 lg:hidden"
                onClick={openMobile}
                aria-label="Open navigation"
                aria-expanded={mobileOpen}
                aria-controls="dashboard-navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="min-w-0 flex-1">
                <h1 className="line-clamp-2 wrap-anywhere text-base leading-tight sm:text-lg font-semibold text-th-text">
                {overview?.status.serverName?.trim() || (overview || overviewError ? 'Status unavailable' : 'Loading…')}
                </h1>
                <p className="truncate text-xs text-th-text-m sm:hidden" title={overview?.status.region}>
                  {overview?.status.region ?? 'Self-hosted cluster'}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2 xl:order-last">
                <ActivityCenter stale={!!overviewError} retry={() => void overviewMutate()} />
                <SessionMenu onRole={setRole} />
                <ThemeToggle />
              </div>
            </div>
            <div
              role="region"
              aria-label="Cluster status"
              tabIndex={0}
              className="mt-1 flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 sm:justify-start sm:gap-x-4 xl:mt-0 xl:justify-end"
            >
              <div className="flex shrink-0 items-center gap-1.5" data-testid="header-cluster">
                <div className="header-chip">
                  <span className="text-th-text-m">Players</span>
                  <span className="font-semibold tabular-nums text-th-text">{overviewError ? '—' : overview?.status.playersOnline ?? '—'}</span>
                </div>
                <div
                  data-testid="header-health"
                  className={cn('header-chip font-semibold', healthPillClass[clusterHealth])}
                >
                  <span
                    className={cn('h-2 w-2 rounded-full', healthDotClass[clusterHealth])}
                    aria-hidden="true"
                  />
                  <span>{overviewError ? 'Unknown' : healthLabel[clusterHealth]}</span>
                </div>
              </div>
              <div className="flex min-w-0 items-center gap-1.5 max-sm:flex-row-reverse max-sm:contents">
                <div data-testid="region-chip" className="header-chip max-sm:hidden max-w-44">
                  <Signal className="h-3.5 w-3.5 text-th-text-m" aria-hidden="true" />
                  <span className="min-w-0 truncate">{overview?.status.region ?? 'Self-hosted cluster'}</span>
                </div>
                <div
                  data-testid="sse-status"
                  role="status"
                  className={cn('header-chip', liveTone)}
                  title="Event stream from the dashboard API"
                >
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      overviewError ? 'bg-th-accent-danger' : sseStatus === 'open'
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.85)]'
                        : sseStatus === 'connecting'
                          ? 'bg-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.85)]'
                          : 'bg-stone-400 dark:bg-slate-500',
                    )}
                    aria-hidden="true"
                  />
                  <span>{liveLabel}</span>
                </div>
              </div>
            </div>
          </header>
          <main id="main-content" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-[1680px] flex-1 scroll-mt-36 px-gutter pt-section pb-[max(2rem,env(safe-area-inset-bottom))]"><Role.Provider value={role}>
            <BrowserPerformance />
            {(role === 'viewer' || role === 'editor') && <p className="mb-4 rounded-xl border border-th-border-m p-3 text-sm">{role === 'viewer' ? 'Viewer · Read-only access' : 'Editor · Service controls and access management require an operator.'}</p>}
            {overviewError && <p className="mb-4 text-sm" role="status">Connection interrupted. {lastSync ? <time dateTime={lastSync.toISOString()}>Last refreshed at {lastSync.toLocaleTimeString()}.</time> : 'Waiting for the first successful refresh.'} <button className="underline" onClick={() => void overviewMutate()} disabled={isValidating}>{isValidating ? 'Reconnecting…' : 'Reconnect'}</button></p>}
            {children}</Role.Provider></main>
        </div>
      </div>
    </div>
  );
}
