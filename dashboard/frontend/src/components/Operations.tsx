import { useState } from 'react';
import { Archive, ArrowUpRight, Bell, Boxes, CalendarClock, Cpu, FileText, History, Map, RotateCcw, Settings, Users, Wrench } from 'lucide-react';
import Link from 'next/link';
import useSWR from 'swr';
import { apiClient } from '@/lib/api';
import { usePreference } from '@/hooks/usePreference';

const tasks = {
  Players: { label: 'Players', icon: Users },
  Characters: { label: 'Grant items', icon: Boxes },
  Maps: { label: 'View maps', icon: Map },
  Backups: { label: 'Backups', icon: Archive },
  Logs: { label: 'View logs', icon: FileText },
  Config: { label: 'Edit config', icon: Settings },
  Updates: { label: 'Check updates', icon: Wrench },
  System: { label: 'System controls', icon: Cpu },
  Watchdog: { label: 'Review incidents', icon: Bell },
};
const pages = Object.keys(tasks) as (keyof typeof tasks)[];

function schedule(enabled?: boolean, next?: string | null) {
  if (enabled === false) return 'Off';
  return next && Number.isFinite(Date.parse(next)) ? new Date(next).toLocaleString() : 'Unavailable';
}

export function Operations() {
  const [links, setLinks] = usePreference<string[]>('overview-links', ['Players', 'Characters', 'Backups', 'Logs']);
  const options = { refreshInterval: 60000 };
  const backup = useSWR('api/backups/schedule', () => apiClient.getBackupSchedule(), options);
  const restart = useSWR('api/system/restart-schedule', () => apiClient.getRestartSchedule(), options);
  const audit = useSWR('recent-audit', () => apiClient.recentActivity(), options);
  const [expanded, expand] = useState(false);
  const event = audit.data?.entries?.[0];
  const events = [
    { label: 'Next backup', href: '/backups', icon: CalendarClock,
      value: backup.isLoading ? 'Checking…' : schedule(backup.data?.enabled, backup.data?.nextRunAt) },
    { label: 'Next restart', href: '/system', icon: RotateCcw,
      value: restart.isLoading ? 'Checking…' : schedule(restart.data?.enabled, restart.data?.nextRestartAt) },
    { label: 'Latest activity', href: '/audit', icon: History,
      value: event ? event.performed_by + ' · ' + event.action.replaceAll('_', ' ')
        : audit.error ? 'Unavailable' : audit.isLoading ? 'Checking…' : 'No events' },
  ];
  return (
    <section aria-label="Quick actions and schedule" className="glass-panel text-sm">
      <div className="grid grid-cols-2 items-stretch gap-2 px-panel py-3 sm:flex sm:flex-wrap sm:items-center">
        {pages.filter(name => links.includes(name)).map(name => {
          const { label, icon: Icon } = tasks[name];
          return (
            <Link key={name} href={'/' + name.toLowerCase() + (name === 'Characters' ? '#choose-recipient' : '')}
              className="dune-button-muted min-w-0 gap-1.5 px-2 text-center text-xs sm:gap-2 sm:px-4 sm:text-sm">
              <Icon className="size-4 shrink-0 text-th-accent" aria-hidden />{label}
            </Link>
          );
        })}
        <details className="col-span-2 ml-auto">
          <summary className="cursor-pointer py-3 text-th-text-s hover:text-th-accent">Edit shortcuts</summary>
          <div className="grid gap-2 sm:grid-cols-3">
            {pages.map(name => (
              <label key={name} className="flex min-h-10 items-center gap-2">
                <input type="checkbox" checked={links.includes(name)}
                  onChange={event => setLinks(event.target.checked ? [...links, name] : links.filter(v => v !== name))} />
                {tasks[name].label}
              </label>
            ))}
          </div>
        </details>
      </div>
      <div className="grid divide-y divide-th-border-m border-t border-th-border-m sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {events.map(({ label, href, icon: Icon, value }) => (
          <Link key={href} className="group flex min-w-0 items-center gap-3 px-panel py-3 hover:bg-th-surface-s" href={href}>
            <Icon className="size-4 shrink-0 text-th-text-m" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-th-text-m">{label}</span>
              <span className="mt-0.5 block font-medium wrap-anywhere">{value}</span>
            </span>
            <ArrowUpRight className="size-4 shrink-0 text-th-text-m group-hover:text-th-accent" aria-hidden />
          </Link>
        ))}
      </div>
      {(audit.data?.entries.length ?? 0) > 1 && (
        <div className="border-t border-th-border-m px-panel">
          <button type="button" className="min-h-11 text-th-accent" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            {expanded ? 'Hide recent changes' : 'Show recent changes'}
          </button>
          {expanded && <ol className="divide-y divide-th-border-m">
            {audit.data?.entries.slice(0, 5).map(item => <li key={item.id} className="flex flex-wrap justify-between gap-2 py-3 wrap-anywhere">
              <span>{item.action.replaceAll('_', ' ')} · {item.performed_by}</span>
              {item.created_at && <time className="text-th-text-m" dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time>}
            </li>)}
          </ol>}
        </div>
      )}
    </section>
  );
}
