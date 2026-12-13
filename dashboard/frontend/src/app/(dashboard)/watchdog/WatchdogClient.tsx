'use client';

import { useAccess } from '@/components/RoleAccess';

import { PageTitle, Readings } from '@/components/Workspace';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Activity, RefreshCcw, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useToast } from '@/components/ToastProvider';
import { ApiError } from '@/components/ApiError';
import { useApiSWR } from '@/hooks/useApiSWR';
import { useNow } from '@/lib/now';
import { apiClient } from '@/lib/api';
import type { MapStatus, WatchdogCrashEvent, WatchdogStatus } from '@/lib/types';

interface WatchdogClientProps {
  initialStatus: WatchdogStatus;
  initialCrashes: WatchdogCrashEvent[];
  initialMaps: MapStatus[];
}

export default function WatchdogClient({
  initialStatus,
  initialCrashes,
  initialMaps,
}: WatchdogClientProps) {
  const { operate } = useAccess();
  const { toast } = useToast();
  const [target, setTarget] = useState<string | null>(null);
  const [restarting, setRestarting] = useState<string | null>(null);

  const now = useNow(60_000);
  const status = useApiSWR('api/watchdog/status', () => apiClient.getWatchdogStatus(), {
    refreshInterval: 15000,
    initialData: initialStatus,
  });
  const crashes = useApiSWR('api/watchdog/crashes', () => apiClient.getWatchdogCrashes(), {
    refreshInterval: 15000,
    initialData: initialCrashes,
  });
  const maps = useApiSWR('api/maps', () => apiClient.getMaps(), {
    refreshInterval: 20000,
    initialData: initialMaps,
  });

  const services = useMemo(() => [...new Set((maps.data ?? []).map((map) => map.name))].sort(), [maps.data]);
  const last24h = useMemo(() => {
    const cutoff = now - 86_400_000;
    const events = crashes.data ?? [];
    return {
      crashes: events.filter((event) => !event.restarted && new Date(event.timestamp).getTime() >= cutoff).length,
      restarts: events.filter((event) => event.restarted && new Date(event.timestamp).getTime() >= cutoff).length,
    };
  }, [crashes.data, now]);

  const handleRestart = async (service: string) => {
    setRestarting(service);
    try {
      const result = await apiClient.restartService(service);
      toast(result.restarted ? service + ' restarted.' : service + ' did not restart.', result.restarted ? 'success' : 'error');
      await Promise.all([crashes.refetch(), maps.refetch(), status.refetch()]);
    } catch {
      toast('Could not confirm restart for ' + service + '. Check its status before retrying.', 'error');
    } finally {
      setRestarting(null);
    }
  };

  const loadError = status.error || crashes.error || maps.error;

  if (loadError) {
    return <ApiError error={loadError} onRetry={() => { void status.refetch(); void crashes.refetch(); void maps.refetch(); }} />;
  }

  return (
    <div className="space-y-section">
      <PageTitle title="Watchdog" hint="Check automatic recovery and restart individual services." />
      <Readings items={[
        ['Watchdog state', status.data?.enabled ? 'Enabled' : 'Disabled'],
        ['Monitored containers', status.data?.monitoredContainers],
        ['Auto restart', status.data?.autoRestart ? 'On' : 'Off'],
        ['Poll interval', status.data?.intervalSeconds + 's'],
        ['Crashes · 24h', last24h.crashes],
        ['Restarts · 24h', last24h.restarts],
      ]} />
      <section className="grid gap-section xl:grid-cols-[0.9fr_1.1fr]">
        <div className="glass-panel p-panel">
          <div className="flex items-center gap-3">
            <div className="rounded-2xl bg-sky-500/10 p-3 text-sky-300">
              <Activity aria-hidden="true" className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-xl font-semibold text-th-text">Restart a service</h2>
            </div>
          </div>
          <div className="mt-5 space-y-3">
            {services.map((service) => (
              <div key={service} className="flex items-center justify-between rounded-2xl border border-th-border-m/80 bg-th-surface-s/50 px-4 py-3">
                <div>
                  <p className="font-medium text-th-text">{service}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setTarget(service)}
                  disabled={!operate || restarting !== null}
                  className="dune-button-muted px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <RefreshCcw aria-hidden="true" className="mr-2 inline h-4 w-4" />
                  {restarting === service ? 'Restarting\u2026' : 'Restart'}
                </button>
              </div>
            ))}
            {services.length === 0 ? <div className="rounded-2xl border border-th-border-m/80 bg-th-surface-s/50 p-6 text-sm text-th-text-m">No monitored map services detected.</div> : null}
          </div>
        </div>

        <div className="glass-panel overflow-hidden">
          <div className="border-b border-th-border-m/80 p-panel">
            <div className="flex items-center gap-3">
              <div className="rounded-2xl bg-red-500/10 p-3 text-red-800 dark:text-red-300">
                <TriangleAlert aria-hidden="true" className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-xl font-semibold text-th-text">Recent recovery events</h2>
              </div>
            </div>
          </div>
          <div role="region" aria-label="Watchdog events" tabIndex={0} className="overflow-x-auto">
            <table className="record-table min-w-full divide-y divide-th-border-m text-left text-sm">
              <thead className="bg-th-bg/40 text-th-text-m">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Time</th>
                  <th scope="col" className="px-4 py-3 font-medium">Service</th>
                  <th scope="col" className="px-4 py-3 font-medium">Exit Code</th>
                  <th scope="col" className="px-4 py-3 font-medium">Restarted</th>
                  <th scope="col" className="px-4 py-3 font-medium">Message</th>
                  <th scope="col" className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-th-border-m/80">
                {(crashes.data ?? []).map((event) => (
                  <tr key={`${event.service}-${event.timestamp}-${event.message}`} className="bg-th-bg/10">
                    <td data-field="Time" className="px-4 py-4 text-th-text-s">{new Date(event.timestamp).toLocaleString()}</td>
                    <td data-field="Service" className="px-4 py-4 font-medium text-th-text">{event.service}</td>
                    <td data-field="Exit Code" className="px-4 py-4 text-th-text-s">{event.exitCode ?? '—'}</td>
                    <td data-field="Restarted" className="px-4 py-4">
                      <span className={`rounded-full px-3 py-1 text-xs tracking-wide ${event.restarted ? 'border border-emerald-500/20 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300' : 'border border-th-border bg-th-surface-s/60 text-th-text-s'}`}>
                        {event.restarted ? 'Yes' : 'No'}
                      </span>
                    </td>
                    <td data-field="Message" className="px-4 py-4 text-th-text-s">{event.message}</td>
                    <td data-field="Action" className="px-4 py-4 text-right">
                      <button
                        type="button"
                        onClick={() => setTarget(event.service)}
                        disabled={!operate || restarting !== null}
                        className="dune-button-muted px-3 py-2 text-xs disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <RefreshCcw aria-hidden="true" className="mr-2 inline h-4 w-4" /> Restart
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {(crashes.data ?? []).length === 0 ? <div className="px-panel py-7 sm:py-9 text-center text-th-text-m">No crash events recorded.</div> : null}
          </div>
        </div>
      </section>
      <ConfirmDialog open={target !== null} title="Restart service?"
        message={'Restarting ' + target + ' may interrupt active connections.'}
        confirmLabel="Restart" variant="danger" onCancel={() => setTarget(null)}
        onConfirm={() => { if (target) void handleRestart(target); setTarget(null); }} />
    </div>
  );
}
