import { ArrowUpRight, ChevronDown, Database, RefreshCcw } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { NetworkSparkline } from '@/components/NetworkSparkline';
import { healthLabel } from '@/lib/health';
import type { DashboardOverview, ServiceStatus } from '@/lib/types';
import { cn, friendlyServiceName } from '@/lib/utils';

export function duration(seconds?: number) {
  if (seconds == null) return '—';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

export function Shortcut({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-th-accent hover:underline">
      {children}<ArrowUpRight className="size-4" aria-hidden="true" />
    </Link>
  );
}

import { usePreference } from '@/hooks/usePreference';

export function OverviewSummary({ data }: { data: DashboardOverview }) {
  const { status, maps, uptime } = data;
  const [hidden, hide] = usePreference<string[]>('overview-hidden', []);
  const summary = [
    { label: 'Players online', value: status.playersOnline, total: status.maxPlayers, href: '/players' },
    { label: 'Maps running', value: maps.filter(map => map.status === 'running').length, total: maps.length, href: '/maps' },
    { label: 'Uptime', value: duration(status.uptimeSeconds), href: '/system' },
    { label: 'Availability (24h)', value: uptime?.events?.length ? `${uptime.availabilityPercent.toFixed(1)}%` : '—', href: '/system' },
  ];
  return (
    <section className="arrakis-horizon overflow-hidden rounded-2xl border border-th-border/70 px-panel py-5 sm:px-7 sm:py-7">
      <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Server overview</h2>
      <div className="mt-5 grid max-w-[40rem] grid-cols-2 gap-x-2 gap-y-4 sm:grid-cols-4 sm:gap-4 xl:max-w-[62%]">
        {summary.filter(item => !hidden.includes(item.label)).map(({ label, value, total, href }) => (
          <Link key={label} href={href} className="group w-fit rounded-sm">
            <span className="text-sm text-th-text-s group-hover:underline">{label}</span>
            <div className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">
              {value ?? '—'}{total != null && total > 0 && <span className="text-base font-normal text-th-text-m"> / {total}</span>}
            </div>
          </Link>
        ))}
      </div>
      <details className="mt-3 text-sm"><summary className="w-fit cursor-pointer py-1">Choose metrics</summary>
        <div className="flex flex-wrap gap-3">{summary.map(({label}) => <label key={label}><input type="checkbox" checked={!hidden.includes(label)} onChange={e => hide(e.target.checked ? hidden.filter(v => v !== label) : [...hidden, label])} /> {label}</label>)}</div>
      </details>
    </section>
  );
}

export function needsAttention(service: ServiceStatus) {
  if (service.status === 'sleeping') return false;
  if (service.status === 'completed' && service.isInit) return false;
  return service.status !== 'healthy';
}

export function ServiceList({ services, busy, controls }: {
  services: ServiceStatus[];
  busy: string | null;
  controls: (service: ServiceStatus) => ReactNode;
}) {

  const sorted = [...services].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)));
  const count = services.filter(needsAttention).length;
  return (
    <section id="services" aria-label="Services" className="scroll-mt-36 glass-panel min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-panel py-3">
        <h2 className="text-lg font-semibold">Services</h2>
        <Shortcut href="/logs">View logs</Shortcut>
      </div>
      {count > 0 && <p className="px-panel pb-3 text-sm text-th-accent">{count} {count === 1 ? 'service needs' : 'services need'} attention</p>}
      {!services.length && <p className="px-panel pb-panel text-sm text-th-text-m">No services reported.</p>}
      {sorted.map(service => {
        const name = service.label || friendlyServiceName(service.name);
        const complete = service.status === 'completed' && service.isInit;
        return (
          <details key={service.name} className="group border-t border-th-border-m">
            <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-panel py-2 text-sm hover:bg-th-bg/50 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1 wrap-anywhere font-medium">{name}</span>
              {!!service.latencyMs && <span className="hidden text-xs tabular-nums text-th-text-m sm:block">{service.latencyMs} ms</span>}
              <span className={cn('inline-flex items-center gap-2 sm:w-28', !needsAttention(service) ? 'text-th-accent-success' : service.status === 'offline' ? 'text-th-accent-danger' : 'text-th-accent')}>
                <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
                {busy === service.name ? 'Working…' : healthLabel[service.status]}
              </span>
              <ChevronDown aria-hidden="true" className="size-4 text-th-text-m group-open:rotate-180" />
            </summary>
            <div className="space-y-3 px-panel pb-4 text-sm text-th-text-s">
              <p className="wrap-anywhere">{service.message || service.name}</p>
              {!!service.latencyMs && <p className="sm:hidden">Health check took {service.latencyMs} ms</p>}
              {complete ? <p>This setup task has finished.</p> : controls(service)}
            </div>
          </details>
        );
      })}
    </section>
  );
}

export function HostPanel({ data }: { data: DashboardOverview }) {
  const { metrics, systemHistory } = data;
  if (!Number.isFinite(metrics?.cpuPercent) || !Number.isFinite(metrics?.memoryPercent) || !Number.isFinite(metrics?.diskPercent)) return <p className="glass-panel p-panel">Host metrics unavailable.</p>;
  return (
    <section className="glass-panel min-w-0 px-panel pb-panel pt-3">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Host resources</h2>
        <Shortcut href="/system">Details</Shortcut>
      </div>
      <div className="space-y-4 text-sm tabular-nums">
        {[
          { label: 'CPU', percent: metrics.cpuPercent },
          { label: 'Memory', percent: metrics.memoryPercent, used: metrics.memoryUsedGb, total: metrics.memoryTotalGb },
          { label: 'Disk', percent: metrics.diskPercent, used: metrics.diskUsedGb, total: metrics.diskTotalGb },
        ].map(({ label, percent, used, total }) => (
          <Link className="block hover:underline" href="/system" key={label}>
            <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
              <span className="flex-1 font-medium">{label}</span>
              {used != null && <span className="text-xs text-th-text-m">{used.toFixed(1)} / {total} GB</span>}
              <span className="font-medium">{percent.toFixed(0)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-th-border/60">
              <div className={cn('h-full rounded-full', percent >= 85 ? 'bg-th-accent-danger' : 'bg-th-accent')} style={{width: Math.min(100, Math.max(0, percent)) + '%'}} />
            </div>
            <Trend label={label} percent={percent} history={systemHistory} />
          </Link>
        ))}
        <div className="border-t border-th-border-m pt-4">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-medium">Network</span>
            <span className="text-xs text-th-text-m">In {metrics.networkInMbps?.toFixed(2) ?? '—'} / Out {metrics.networkOutMbps?.toFixed(2) ?? '—'} Mbps</span>
          </div>
          {!!systemHistory?.points?.length && <NetworkSparkline history={systemHistory.points} height={62} />}
        </div>
      </div>
    </section>
  );
}

export function BackupPanel({ backups, now, saving, canOperate, onBackup }: {
  backups: DashboardOverview['backups'];
  now: number;
  saving: boolean;
  canOperate: boolean;
  onBackup: () => void;
}) {
  const latest = backups.filter(item => item.status === 'ready')
    .sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const age = latest && now ? Math.max(0, now - Date.parse(latest.createdAt)) : null;
  const running = saving || backups.some(item => item.status === 'running');
  return (
    <section className="glass-panel px-panel pb-panel pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Backups</h2>
        <Shortcut href="/backups">Manage</Shortcut>
      </div>
      {latest ? (
        <div className="mt-2 text-sm text-th-text-s">
          <p className={cn(age != null && age > 86400000 && 'text-th-accent')}>
            Last successful backup {age == null ? '' : age < 60000 ? 'just now' : duration(age / 1000) + ' ago'}
          </p>
          <p className="mt-1 text-xs capitalize">{latest.scope} / {(latest.sizeBytes / 1048576).toFixed(1)} MB</p>
        </div>
      ) : <p className="mt-2 text-sm text-th-text-s">No completed backups reported. Create a full backup before changing server settings.</p>}
      <button type="button" disabled={!canOperate || running} onClick={onBackup} className="dune-button mt-4 gap-2">
        <Database className="size-4" aria-hidden="true" />{running ? 'Backing up…' : 'Backup now'}
      </button>
    </section>
  );
}

export function MapPanel({ maps, busy, canOperate, restart }: {
  maps: DashboardOverview['maps'];
  busy: boolean;
  canOperate: boolean;
  restart: () => void;
}) {
  const sleeping = maps.filter(map => map.status !== 'running' && map.fleet?.managed && map.fleet.state === 'sleeping');
  const visible = maps.filter(map => !(map.status !== 'running' && map.fleet?.managed && map.fleet.state === 'sleeping'));
  const bulkTargets = maps.filter(map => map.status === 'running' && !map.fleet?.managed);
  return (
    <section id="services" aria-label="Services" className="scroll-mt-36 glass-panel min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-panel py-3">
        <h2 className="text-lg font-semibold">Map servers</h2>
        <Shortcut href="/maps">Manage maps</Shortcut>
      </div>
      {!maps.length && <p className="px-panel pb-4 text-sm text-th-text-m">No maps reported.</p>}
      {visible.map(map => (
        <div key={map.name} className="border-t border-th-border-m px-panel py-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold wrap-anywhere" title={map.name}>{friendlyServiceName(map.name)}</h3>
            <span className={cn('capitalize', map.status === 'running' ? 'text-th-accent-success' : 'text-th-accent')}>{map.fleet?.state === 'sleeping' ? 'sleeping' : map.status}</span>
          </div>
          {map.status === 'running' && <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs tabular-nums text-th-text-s">
            <span>{map.players} {map.players === 1 ? 'player' : 'players'}</span>
            <span>CPU {map.cpuPercent == null ? '—' : map.cpuPercent.toFixed(0) + '%'}</span>
            <span>RAM {map.memoryUsedMb} / {map.memoryLimitMb} MB{map.memoryLimitMb > 0 && ` (${Math.round(map.memoryUsedMb * 100 / map.memoryLimitMb)}%)`}</span>
            <span>Up {duration(map.uptimeSeconds)}</span>
          </div>}
        </div>
      ))}
      {sleeping.length > 0 && <p className="border-t border-th-border-m px-panel py-3 text-sm text-th-text-m">{sleeping.length} on-demand maps sleeping — manage them on the Maps page.</p>}
      <div className="border-t border-th-border-m px-panel py-3">
        <button type="button" className="dune-button-muted gap-2" disabled={!canOperate || busy || !bulkTargets.length} onClick={restart}>
          <RefreshCcw aria-hidden="true" className="size-4" />{busy ? 'Restarting…' : sleeping.length ? 'Restart running core maps' : 'Restart all maps'}
        </button>
      </div>
    </section>
  );
}

function Trend({ label, percent, history }: { label: string; percent: number; history: DashboardOverview['systemHistory'] }) {
  const first = history?.points?.[0];
  if (!first || history.points.length < 2) return null;
  const previous = label === 'CPU' ? first.cpuPercent : label === 'Memory' ? first.memoryPercent : first.diskPercent;
  if (!Number.isFinite(previous)) return null;
  const delta = percent - previous;
  return <span className="text-xs text-th-text-m">{delta > 0 ? '+' : ''}{delta.toFixed(1)} percentage points since {new Date(first.timestamp).toLocaleString()}</span>;
}
