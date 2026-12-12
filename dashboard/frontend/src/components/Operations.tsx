import Link from 'next/link';
import useSWR from 'swr';
import { apiClient } from '@/lib/api';
import { usePreference } from '@/hooks/usePreference';

const pages = ['Players', 'Characters', 'Maps', 'Backups', 'Logs', 'Config', 'Updates', 'System', 'Watchdog'];
function schedule(enabled?: boolean, next?: string | null) {
  if (enabled === false) return 'Off';
  return next && Number.isFinite(Date.parse(next)) ? new Date(next).toLocaleString() : 'Unavailable';
}

export function Operations() {
  const [links, setLinks] = usePreference('overview-links', ['Players', 'Logs']);
  const options = { refreshInterval: 60000 };
  const backup = useSWR('api/backups/schedule', () => apiClient.getBackupSchedule(), options);
  const restart = useSWR('api/system/restart-schedule', () => apiClient.getRestartSchedule(), options);
  const audit = useSWR('recent-audit', () => apiClient.recentActivity(), options);
  const event = audit.data?.entries?.[0];
  return <section className="glass-panel flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-3 text-sm">
    <Link className="hover:underline" href="/backups">Next backup · {backup.isLoading ? 'Checking…' : schedule(backup.data?.enabled, backup.data?.nextRunAt)}</Link>
    <Link className="hover:underline" href="/system">Next restart · {restart.isLoading ? 'Checking…' : schedule(restart.data?.enabled, restart.data?.nextRestartAt)}</Link>
    <Link className="min-w-0 flex-auto wrap-anywhere hover:underline" href="/audit">Latest activity · {event ? event.performed_by + ' · ' + event.action : audit.error ? 'Unavailable' : audit.isLoading ? 'Checking…' : 'No events'}</Link>
    {pages.filter(name => links.includes(name)).map(name => <Link className="text-th-accent hover:underline" key={name} href={'/' + name.toLowerCase()}>{name}</Link>)}
    <details><summary className="cursor-pointer py-2">Edit shortcuts</summary>
      <div className="flex flex-wrap gap-3">{pages.map(name => <label key={name}><input type="checkbox" checked={links.includes(name)} onChange={e => setLinks(e.target.checked ? [...links, name] : links.filter(v => v !== name))} /> {name}</label>)}</div>
    </details>
  </section>;
}
