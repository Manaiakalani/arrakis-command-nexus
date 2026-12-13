'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Coins,
  Cpu,
  Database,
  Download,
  Gauge,
  Globe,
  Home,
  KeyRound,
  Map,
  Megaphone,
  MessageSquare,
  Settings,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Terminal,
  UserCog,
  Users,
  ChevronDown,
  Search,
  ExternalLink,
  X,
} from 'lucide-react';

import { usePreference } from '@/hooks/usePreference';
import { cn } from '@/lib/utils';
import type { SystemVersion } from '@/lib/types';

const navigationSections = [
  {
    header: 'Monitor',
    items: [
      { href: '/', label: 'Overview', icon: Home, keywords: 'dashboard home health' },
      { href: '/maps', label: 'Maps', icon: Map, keywords: 'fleet restart shards' },
      { href: '/system', label: 'System', icon: Cpu, keywords: 'cpu disk usage memory metrics uptime shutdown restart server power' },
      { href: '/logs', label: 'Logs', icon: Terminal, keywords: 'stream console' },
      { href: '/watchdog', label: 'Watchdog', icon: ShieldAlert, keywords: 'crashes incidents restart' },
    ],
  },
  {
    header: 'Community',
    items: [
      { href: '/players', label: 'Players', icon: Users, keywords: 'online ban history allowlist teleport' },
      { href: '/characters', label: 'Characters', icon: UserCog, keywords: 'spawn spawnable items give grant resources inventory stats health character' },
      { href: '/moderation', label: 'Moderation', icon: Shield, keywords: 'spam chat guard' },
      { href: '/economy', label: 'Economy', icon: Coins, keywords: 'alerts solari' },
      { href: '/announcements', label: 'Announcements', icon: Megaphone, keywords: 'messages broadcast schedule' },
      { href: '/discord', label: 'Discord', icon: MessageSquare, keywords: 'webhooks notifications' },
    ],
  },
  {
    header: 'Server',
    items: [
      { href: '/backups', label: 'Backups', icon: Database, keywords: 'create backup restore recovery snapshots schedule' },
      { href: '/updates', label: 'Updates', icon: Download, keywords: 'steam rollback version' },
      { href: '/resources', label: 'Resource limits', icon: Gauge, keywords: 'resources cpu ram memory caps' },
      { href: '/game-settings', label: 'Game settings', icon: SlidersHorizontal, keywords: 'gameplay' },
      { href: '/config', label: 'Config files', icon: Settings, keywords: 'configuration ini drift' },
    ],
  },
  {
    header: 'Administration',
    items: [
      { href: '/audit', label: 'Audit trail', icon: ClipboardList, keywords: 'history events' },
      { href: '/settings', label: 'Dashboard settings', icon: KeyRound, keywords: 'account password access admin users mfa' },
      { href: '/public', label: 'Public status', icon: Globe, keywords: 'share' },
    ],
  },
];

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onToggle: () => void;
  onClose: () => void;
  version?: SystemVersion;
  closeRef?: React.RefObject<HTMLButtonElement | null>;
}

export function Sidebar({ collapsed, mobileOpen, onToggle, onClose, version, closeRef }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const timer = useRef<number | undefined>(undefined);
  function cancelPreview() { window.clearTimeout(timer.current); }
  function anticipate(href: string) {
    cancelPreview();
    const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (!navigator.onLine || network?.saveData || network?.effectiveType?.includes('2g') ||
        href === pathname || href === '/public') return;
    timer.current = window.setTimeout(() => router.prefetch(href), 140);
  }
  useEffect(() => cancelPreview, [pathname]);
  const asideRef = useRef<HTMLElement>(null);
  const environmentLabel = version?.environment === 'beta' ? 'PTC' : 'Retail';
  // Desktop collapse must not strip labels from the phone drawer.
  const compact = collapsed && !mobileOpen;
  const [folded, setFolded] = usePreference<string[]>('navigation-folded', []);
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const term = compact ? '' : query.trim().toLowerCase();
  const sections = navigationSections.map((section) => ({
    ...section,
    items: section.items.filter(({ label, keywords }) => {
      const text = [label, keywords, section.header].join(' ').toLowerCase();
      return term.split(/\s+/).every(word => text.includes(word));
    }),
  })).filter((section) => section.items.length);

  function leaveNavigation() {
    setQuery('');
    if (mobileOpen) onClose();
  }

  useEffect(() => {
    if (!mobileOpen) return;
    const aside = asideRef.current;
    if (!aside) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setQuery('');
      if (event.key !== 'Tab') return;
      const items = [...aside.querySelectorAll<HTMLElement>('a[href], input, button:not([disabled])')]
        .filter((item) => item.getClientRects().length > 0);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  return (
    <>
      <div
        className={cn(
          'fixed inset-0 z-40 bg-th-bg/70 backdrop-blur-sm transition-opacity duration-200 lg:hidden',
          mobileOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
        )}
        onClick={leaveNavigation}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') onClose();
        }}
        role="presentation"
        data-testid="sidebar-backdrop"
        aria-hidden="true"
      />

      <aside
        ref={asideRef}
        data-testid="sidebar"
        role={mobileOpen ? 'dialog' : undefined}
        aria-modal={mobileOpen ? true : undefined}
        id="dashboard-navigation"
        aria-label="Navigation"
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[min(17rem,calc(100vw-3.25rem))] flex-col overflow-x-hidden border-r border-th-border-m/70 bg-th-bg pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
          'transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]',
          compact ? 'lg:w-[4.5rem]' : 'lg:w-[17rem]',
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0 max-lg:invisible',
        )}
      >
        <div className={cn(
          'flex border-b border-th-border-m/50',
          compact ? 'flex-col items-center gap-2 px-2 py-3' : 'items-center justify-between gap-2 px-3 py-3',
        )}>
          <div className={cn(
            'flex min-w-0 items-center overflow-hidden',
            compact ? 'justify-center p-2' : 'min-w-0 flex-1 gap-3 px-2',
          )}>
            <span
              aria-hidden="true"
              className={cn(
                'shrink-0 rounded-[25%] bg-[url(/arrakis-worm.svg)] bg-contain bg-no-repeat',
                compact ? 'size-9' : 'size-10',
              )}
            />
            {!compact && (
              <div className="min-w-0 overflow-hidden">
                <p className="truncate text-lg font-semibold leading-tight text-th-text">Arrakis</p>
                <p className="truncate text-xs text-th-text-m">Command Nexus</p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => { setQuery(''); onToggle(); }}
            data-testid="sidebar-toggle"
            className={cn(
              'hidden h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-th-border/60 bg-th-surface-s/60 text-th-text-m lg:inline-flex',
              'transition-[color,background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-th-border hover:bg-th-surface hover:text-th-text-s active:scale-[0.97]',
            )}
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-pressed={collapsed}
          >
            {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
          </button>

          <button
            ref={closeRef}
            type="button"
            onClick={leaveNavigation}
            data-testid="sidebar-close"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-th-border/60 bg-th-surface-s/60 text-th-text-m transition-[color,background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:border-th-border hover:bg-th-surface hover:text-th-text-s active:scale-[0.97] lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!compact && (
          <div className="relative mx-4 mt-3">
            <Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-th-text-m" aria-hidden="true" />
            <input
              ref={search}
              id="page-finder"
              aria-keyshortcuts="Control+k Meta+k"
              aria-label="Find a page"
              placeholder="Find a task…"
              value={query}
              className="h-11 w-full rounded-lg border border-th-border bg-th-surface-s pl-9 pr-16 text-sm placeholder:text-th-text-m"
              onChange={(event) => {
                setQuery(event.target.value);
                asideRef.current?.querySelector('nav')?.scrollTo(0, 0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && query) {
                  event.stopPropagation();
                  setQuery('');
                }
                if (event.key === 'ArrowDown' && term) {
                  event.preventDefault();
                  asideRef.current?.querySelector<HTMLAnchorElement>('nav a')?.focus();
                }
                if (event.key === 'Enter' && term && !event.nativeEvent.isComposing) {
                  asideRef.current?.querySelector<HTMLAnchorElement>('nav a')?.click();
                }
              }}
            />
            {!query && <kbd aria-hidden className="pointer-events-none absolute right-2 top-3 hidden text-xs text-th-text-m lg:block">⌘/Ctrl K</kbd>}
            {query && (
              <button type="button" aria-label="Clear search" className="absolute right-0 top-0 grid size-11 place-items-center"
                onClick={() => { setQuery(''); search.current?.focus(); }}>
                <X className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        <nav className="mx-2 mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3" aria-label="Dashboard"
          onKeyDown={event => {
            if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
            const items = Array.from(event.currentTarget.querySelectorAll('a'));
            const index = items.indexOf(event.target as HTMLAnchorElement);
            if (index === -1) return;
            event.preventDefault();
            if (index === 0 && event.key === 'ArrowUp' && search.current) search.current.focus();
            else items[(index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus();
          }}>
          {sections.length === 0 && <p role="status" className="px-2 py-5 text-sm text-th-text-m">No matching pages. Try a task like “restore” or “ban”.</p>}
          {sections.map(({ header, items }) => {
            const hidden = !compact && !term && folded.includes(header);
            return (
            <div key={header} className={compact ? 'mt-2 border-b border-th-border-m pb-2' : 'mt-1'}>
              {!compact && (term ? <p className="px-3 py-2 text-xs text-th-text-m">{header}</p> :
                <button type="button" aria-expanded={!hidden}
                  className="dune-focus flex min-h-11 pointer-fine:min-h-9 w-full items-center justify-between rounded-lg px-3 text-xs font-semibold text-th-text-m hover:text-th-text"
                  onClick={() => setFolded(hidden ? folded.filter(name => name !== header) : [...folded, header])}>
                  {header}
                  <ChevronDown aria-hidden className={cn('size-3.5', hidden && '-rotate-90')} />
                </button>)}
              {!hidden && items.map(({ href, label, icon: Icon }) => (
                <Link
                  key={href}
                  href={href === '/characters' && /grant|spawn|give|items/.test(term) ? '/characters#choose-recipient' : href}
                  prefetch={false}
                  onMouseEnter={() => anticipate(href)} onMouseLeave={cancelPreview}
                  onFocus={() => anticipate(href)} onBlur={cancelPreview}
                  onClick={leaveNavigation}
                  title={compact ? label : undefined}
                  aria-current={pathname === href ? 'page' : undefined}
                  target={href === '/public' ? '_blank' : undefined}
                  rel={href === '/public' ? 'noreferrer' : undefined}
                  className={cn(
                    'flex min-h-11 items-center rounded-lg text-sm font-medium transition-colors lg:pointer-fine:min-h-9',
                    compact ? 'justify-center' : 'gap-3 px-3',
                    pathname === href ? 'bg-th-accent/15 text-th-accent font-semibold' : 'text-th-text-s hover:bg-th-surface-s hover:text-th-text',
                  )}
                >
                  <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" />
                  <span className={compact ? 'sr-only opacity-0' : ''}>{label}</span>
                  {!compact && href === '/public' && <ExternalLink className="ml-auto size-3.5" aria-label="Opens in a new tab" />}
                </Link>
              ))}
            </div>
            );
          })}
        </nav>
        <div className="mx-3 border-t border-th-border-m py-2">
          {!compact && version && (
            <p className="truncate px-3 py-2 text-xs text-th-text-m">
              v{version.version} / {version.profile} / {environmentLabel}
            </p>
          )}
          <button
            type="button"
            onClick={() => { setQuery(''); onToggle(); }}
            data-testid="sidebar-minimize"
            className={cn(
              'hidden lg:inline-flex min-h-11 w-full items-center rounded-xl border border-th-border/60 bg-th-surface-s/60 text-th-text-m',
              'transition-colors duration-150 hover:border-th-border hover:bg-th-surface hover:text-th-text-s',
              collapsed ? 'justify-center px-0' : 'gap-2 px-3',
            )}
            aria-label={collapsed ? 'Expand navigation' : 'Minimize navigation'}
            aria-pressed={collapsed}
            title={collapsed ? 'Expand sidebar' : 'Minimize sidebar'}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            {!collapsed && <span className="text-xs font-medium">Minimize</span>}
          </button>
        </div>
      </aside>
    </>
  );
}
