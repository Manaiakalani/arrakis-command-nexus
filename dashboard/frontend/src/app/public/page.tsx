'use client';

import { Readings } from '@/components/Workspace';
import { useEffect, useState } from 'react';

interface PublicStatus {
  serverName: string;
  status: 'online' | 'degraded' | 'offline' | 'unknown';
  playersOnline: number;
  maxPlayers: number;
  mapsActive: number;
  uptimeSeconds: number;
  version: string;
  region: string;
  lastUpdated: string;
}

function formatUptime(seconds: number) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

const statusStyles = {
  online: { bg: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300', label: 'Online' },
  degraded: { bg: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-300', label: 'Degraded' },
  offline: { bg: 'bg-red-500', text: 'text-red-700 dark:text-red-300', label: 'Offline' },
  unknown: { bg: 'bg-slate-500', text: 'text-th-text-s', label: 'Unknown' },
};

export default function PublicStatusPage() {
  const [data, setData] = useState<PublicStatus | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const response = await fetch('/api/public/status', { cache: 'no-store' });
        if (!response.ok) {
          setError(true);
          return;
        }

        setData(await response.json());
        setError(false);
      } catch {
        setError(true);
      }
    };

    fetchStatus();
    const interval = setInterval(fetchStatus, 15000);
    return () => clearInterval(interval);
  }, []);

  const status = error ? 'unknown' : data?.status ?? 'unknown';
  const styles = statusStyles[status];

  return (
    <main className="min-h-screen bg-th-bg px-4 py-10 sm:py-24">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="glass-panel arrakis-horizon p-6 sm:p-10">
          <p className="text-sm font-medium text-th-text-m">Dune Awakening · Server status</p>
          <h1 className="mt-2 break-words text-3xl font-semibold tracking-tight text-th-text sm:max-w-[55%] sm:text-4xl">{data?.serverName ?? 'Server Status'}</h1>
          <div role="status" className="mt-5 flex items-center gap-2 font-medium text-th-text">
            <span className={'size-3 rounded-full ' + styles.bg} />
            {!data && !error ? 'Checking status…' : styles.label}
          </div>
        </header>
        {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 text-sm text-th-text">
          Unable to refresh server status.{data && ' Showing the last available values.'}
          <button type="button" className="dune-button-muted" onClick={() => window.location.reload()}>Try again</button>
        </div>}
        <Readings items={[
          ['Players Online', data ? data.playersOnline + ' / ' + data.maxPlayers : '—'],
          ['Active Maps', data?.mapsActive],
          ['Uptime', data ? formatUptime(data.uptimeSeconds) : '—'],
          ['Region', data?.region],
        ]} />
        <footer className="flex flex-wrap justify-between gap-3 text-sm text-th-text-m">
          <span>Build {data?.version ?? '—'}</span>
          <span>{data?.lastUpdated && 'Last updated ' + new Date(data.lastUpdated).toLocaleString()} · Refreshes every 15 seconds</span>
        </footer>
      </div>
    </main>
  );
}
