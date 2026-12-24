'use client';

import { Archive, ChevronDown, ChevronUp, Play, RefreshCcw, Square } from 'lucide-react';
import { useMemo, useState } from 'react';

import type { MapStatus } from '@/lib/types';
import { cn, friendlyServiceName } from '@/lib/utils';

interface MapCardProps {
  map: MapStatus;
  busy?: boolean;
  onAction: (mapName: string, action: 'start' | 'stop' | 'restart') => Promise<void> | void;
  onHold?: (name: string) => void;
  onBackup?: (mapName: string) => Promise<void> | void;
}

const badgeStyles: Record<MapStatus['status'], string> = {
  running: 'border-emerald-500/30 bg-emerald-500/10 text-th-accent-success',
  stopped: 'border-th-border bg-th-surface-s/70 text-th-text-s',
  completed: 'border-sky-500/20 bg-sky-500/10 text-sky-800 dark:text-sky-300',
  error: 'border-red-500/30 bg-red-500/10 text-th-accent-danger',
  starting: 'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300',
  stopping: 'border-amber-500/30 bg-amber-500/10 text-th-accent',
};

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${Math.floor(seconds)}s`;
}

export function MapCard({ map, busy, onAction, onBackup, onHold }: MapCardProps) {
  const fleet = map.fleet;
  const managed = fleet?.managed;
  const state = fleet?.stale ? 'Status delayed' : fleet?.state ?? map.status;
  const sleeping = map.status !== 'running' && (fleet?.state === 'sleeping' || state === 'sleeping');
  const title = managed && fleet?.map ? fleet.map.replace(/^CB_/, '').replaceAll('_', ' ') : friendlyServiceName(map.name);
  const [expanded, setExpanded] = useState(false);
  const memoryPercent = useMemo(() => {
    if (!map.memoryLimitMb) {
      return 0;
    }
    return Math.min(100, Math.round((map.memoryUsedMb / map.memoryLimitMb) * 100));
  }, [map.memoryLimitMb, map.memoryUsedMb]);

  return (
    <div className="glass-panel min-w-0 p-panel wrap-anywhere">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-xl font-semibold text-th-text" title={map.name}>{title}</h3>
            <span className={cn('rounded-md border px-2 py-1 text-xs font-medium capitalize', badgeStyles[map.status])}>
              {state}
            </span>
          </div>
          {fleet && <p className="mt-2 text-sm text-th-text-s">
            {managed ? 'On demand' : 'Always on'} · Partition {fleet.partition}
            {managed && !fleet.stale && (fleet.queue ? ' · Listening' : ' · Queue unavailable')}
            {state === 'idle' && ` · Sleeps in ${formatUptime(Math.max(0, 900 - (fleet.idle ?? 0)))}`}
            {state === 'held' && ` · Held for ${formatUptime(fleet.held)}`}
          </p>}
          <p className="mt-2 text-sm text-th-text-m">
            {sleeping ? 'Asleep — wakes on travel or Wake' : `${map.players}${map.maxPlayers ? ` / ${map.maxPlayers}` : ''} players online`}
          </p>
        </div>
        {(map.notes || Object.keys(map.settings ?? {}).length > 0) && <button type="button" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)} className="dune-button-muted" aria-label={expanded ? 'Collapse details' : 'Expand details'}>
          {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <p className="text-xs text-th-text-m">CPU</p>
          <p className="mt-0.5 text-lg font-semibold tabular-nums text-th-text">{map.status === 'running' && map.cpuPercent != null ? `${map.cpuPercent}%` : '—'}</p>
        </div>
        <div className="min-w-0">
          <p className="text-xs text-th-text-m">Uptime</p>
          <p className="mt-0.5 text-lg font-semibold tabular-nums text-th-text">{map.status === 'running' && map.uptimeSeconds ? formatUptime(map.uptimeSeconds) : '—'}</p>
        </div>
      </div>

      <div className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-th-text-m">
          <span>Memory</span>
          <span>{map.status === 'running' ? `${map.memoryUsedMb} MB / ${map.memoryLimitMb} MB` : '—'}</span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-th-border/60">
          <div className={cn('h-full rounded-full', memoryPercent >= 85 ? 'bg-th-accent-danger' : 'bg-th-accent')} style={{ width: `${map.status === 'running' ? memoryPercent : 0}%` }} />
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-2 border-t border-th-border-m pt-4 [&>button]:grow [&>button]:px-3 [&>button]:disabled:opacity-50">
        {managed && onHold && !sleeping && (
          <button type="button" disabled={busy || fleet?.stale} onClick={() => onHold(map.name)} className="dune-button-muted">Keep awake 1h</button>
        )}
        {map.status === 'stopped' || map.status === 'error' ? (
          <button type="button" disabled={busy || fleet?.stale} onClick={() => void onAction(map.name, 'start')} className="dune-button">
            <Play className="mr-2 h-4 w-4" /> {managed ? 'Wake' : 'Start'}
          </button>
        ) : null}
        {map.status === 'running' ? (
          <button type="button" disabled={busy || fleet?.stale || (managed && (fleet.online > 0 || !['idle', 'held'].includes(state)))} onClick={() => void onAction(map.name, 'stop')} className="dune-button-muted">
            <Square className="mr-2 h-4 w-4" /> {managed ? 'Sleep' : 'Stop'}
          </button>
        ) : null}
        {!managed && (map.status === 'running' || map.status === 'error') ? (
          <button type="button" disabled={busy} onClick={() => void onAction(map.name, 'restart')} className="dune-button-muted">
            <RefreshCcw className="mr-2 h-4 w-4" /> Restart
          </button>
        ) : null}
        {onBackup ? (
          <button type="button" disabled={busy} onClick={() => void onBackup(map.name)} className="dune-button-muted">
            <Archive className="mr-2 h-4 w-4" /> Backup
          </button>
        ) : null}
      </div>

      {expanded ? (
        <div className="mt-5 grid gap-3 rounded-2xl border border-th-border/70 bg-th-surface-s/50 p-4 text-sm text-th-text-s sm:grid-cols-2">
          {Object.entries(map.settings ?? {}).map(([key, value]) => (
            <div key={key}>
              <p className="text-xs tracking-wide text-th-text-m">{key}</p>
              <p className="mt-1 text-base text-th-text">{String(value)}</p>
            </div>
          ))}
          {map.notes ? <p className="sm:col-span-2 text-th-text-m">{map.notes}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
