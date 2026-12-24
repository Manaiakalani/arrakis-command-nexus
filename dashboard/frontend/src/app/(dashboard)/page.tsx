'use client';

import { ChevronDown, RefreshCcw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';

import { Operations } from '@/components/Operations';
import { useAccess } from '@/components/RoleAccess';
import { ApiError } from '@/components/ApiError';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useToast } from '@/components/ToastProvider';
import { apiClient } from '@/lib/api';
import { useNow } from '@/lib/now';
import type { ServiceStatus } from '@/lib/types';
import { cn, friendlyServiceName } from '@/lib/utils';

import { needsAttention, BackupPanel, HostPanel, MapPanel, OverviewSummary, ServiceList, Shortcut } from './OverviewPanels';

interface Decision {
  title: string;
  message: string;
  confirmLabel: string;
  variant?: 'danger' | 'default';
  run: () => Promise<void>;
}

export default function OverviewPage() {
  const { operate } = useAccess();
  const { toast } = useToast();
  const now = useNow(60_000);
  // DashboardShell owns live updates and periodic reconciliation for this key.
  const { data, error, mutate } = useSWR('api/overview', () => apiClient.getOverview(), { refreshInterval: 0 });
  const [busyService, setBusyService] = useState<string | null>(null);
  const [pending, setPending] = useState<Decision | null>(null);
  const [saving, setSaving] = useState(false);
  const [restarting, setRestarting] = useState(false);

  if (!data) {
    return error ? <ApiError title="Couldn’t load server overview" error={error} onRetry={() => void mutate()} /> : (
      <div role="status" className="space-y-section">
        <div className="glass-panel flex min-h-44 items-center p-6">Loading server overview…</div>
        <div className="grid gap-section md:grid-cols-2" aria-hidden="true">
          <div className="glass-panel h-80 animate-pulse" />
          <div className="glass-panel h-80 animate-pulse" />
        </div>
      </div>
    );
  }

  const { maps, readiness, status, backups, uptime } = data;
  const running = maps.filter(map => map.status === 'running');
  const services = status?.services ?? [];
  const director = services.find(service => service.name.toLowerCase().includes('director'));

  async function serviceAction(service: ServiceStatus, action: 'start' | 'stop' | 'restart') {
    const label = service.label || friendlyServiceName(service.name);
    setBusyService(service.name);
    try {
      if (action === 'start') await apiClient.startService(service.name);
      else if (action === 'stop') await apiClient.stopService(service.name);
      else await apiClient.restartServiceDirect(service.name);
      toast(`${label} ${action === 'stop' ? 'stopped' : action + 'ed'}.`, 'success');
      await mutate();
    } catch (err) {
      toast(`Couldn’t ${action} ${label}. ${err instanceof Error ? err.message : ''}`, 'error');
    } finally {
      setBusyService(null);
    }
  }

  function controls(service: ServiceStatus) {
    const label = service.label || friendlyServiceName(service.name);
    const busy = !!busyService || restarting;
    if (service.status !== 'healthy') {
      return <button type="button" className="dune-button" disabled={busy || service.status === 'starting'}
        onClick={() => void serviceAction(service, 'start')}>Start {label}</button>;
    }
    return (
      <div className="flex flex-wrap gap-3">
        <button type="button" className="dune-button-muted" disabled={busy} aria-label={`Restart ${label}`}
          onClick={() => setPending({
            title: `Restart ${label}?`,
            message: 'Anyone using this service will be interrupted until it comes back.',
            confirmLabel: 'Restart',
            run: () => serviceAction(service, 'restart'),
          })}>Restart</button>
        <button type="button" className="dune-button-muted text-th-accent-danger" disabled={busy} aria-label={`Stop ${label}`}
          onClick={() => setPending({
            title: `Stop ${label}?`,
            message: 'This takes the service offline until you start it again.',
            confirmLabel: 'Stop service',
            variant: 'danger',
            run: () => serviceAction(service, 'stop'),
          })}>Stop</button>
      </div>
    );
  }

  async function restartAll() {
    setRestarting(true);
    try {
      const targets = running.filter(map => !map.fleet?.managed);
      const results = await Promise.allSettled(targets.map(map => apiClient.restartMap(map.name)));
      const failed = targets.filter((_, index) => results[index].status === 'rejected');
      if (failed.length) toast(`Couldn’t restart ${failed.map(map => map.name).join(', ')}.`, 'error');
      else toast('All running maps are restarting.', 'success');
      await mutate();
    } finally {
      setRestarting(false);
    }
  }

  async function backupNow() {
    setSaving(true);
    try {
      await apiClient.createBackup('full');
      toast('Full backup requested.', 'success');
      await mutate();
    } catch (err) {
      toast(`Backup failed. ${err instanceof Error ? err.message : ''}`, 'error');
    } finally {
      setSaving(false);
    }
  }

  const checkLabels = { ok: 'Passed', warn: 'Warning', fail: 'Failed' };
  const affected = services.filter(needsAttention);
  const stopped = maps.filter(map => map.status !== 'running' && !(map.fleet?.managed && map.fleet.state === 'sleeping'));
  const impacted = uptime?.events?.length ? uptime.events.filter(event => event.status !== 'up').length : null;
  return (
    <div className="space-y-section">
      <ApiError error={error ?? null} title="Refresh failed. Showing the last available overview." onRetry={() => void mutate()} />

      {(affected.length > 0 || stopped.length > 0) && (
        <section aria-label="Needs attention" className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-th-accent/40 bg-th-accent/5 px-panel py-2 text-sm">
          <h2 className="font-semibold">Needs attention</h2>
          {affected.length > 0 && <a className="inline-flex min-h-11 items-center text-th-accent underline underline-offset-4 wrap-anywhere" href="#services">
            Review services · {affected.map(service => friendlyServiceName(service.name)).join(', ')}
          </a>}
          {stopped.length > 0 && <a className="inline-flex min-h-11 items-center text-th-accent underline underline-offset-4 wrap-anywhere" href="/maps#fleet">
            Maps not running · {stopped.map(map => map.name).join(', ')}
          </a>}
        </section>
      )}
      {readiness?.status === 'ok' && <OverviewSummary data={data} />}
      {!status?.status && <p role="alert" className="text-th-accent">Server status unavailable. <button className="underline" type="button" onClick={() => void mutate()}>Retry</button></p>}
      {readiness?.checks?.length ? (
        <details className="group glass-panel" open={readiness.status !== 'ok'}>
          <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-panel py-3 text-sm [&::-webkit-details-marker]:hidden">
            <ShieldCheck className={cn('size-5 shrink-0', readiness.status === 'ok' ? 'text-th-accent-success' : 'text-th-accent')} aria-hidden="true" />
            <span className="flex-1 font-medium">{readiness.status === 'ok' ? 'Server checks passed' : 'Server checks need attention'}</span>
            <span className="text-th-text-m">{readiness.checks.length} {readiness.checks.length === 1 ? 'check' : 'checks'}</span>
            <ChevronDown className="size-4 group-open:rotate-180" aria-hidden="true" />
          </summary>
          {readiness.checks.map(check => (
            <div key={check.name} className="flex flex-wrap items-baseline gap-2 border-t border-th-border-m px-panel py-3 text-sm">
              <span className="font-medium capitalize">{check.name}</span>
              <span className="min-w-0 flex-1 wrap-anywhere text-th-text-s">{check.message}</span>
              <span className={check.status === 'ok' ? 'text-th-accent-success' : 'text-th-accent'}>{checkLabels[check.status]}</span>
            </div>
          ))}
        </details>
      ) : <p className="glass-panel p-4 text-sm text-th-text-s">Server checks unavailable.</p>}

      {readiness?.status !== 'ok' && <OverviewSummary data={data} />}
      <Operations />
      <div className="grid items-start gap-section xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="contents xl:block xl:space-y-section">
          <ServiceList services={services} busy={busyService} controls={operate ? controls : () => null} />
          <div className="order-3">
            <MapPanel maps={maps} busy={restarting || !!busyService} canOperate={operate} restart={() => {
              const targets = running.filter(map => !map.fleet?.managed);
              setPending({
                title: targets.length === running.length ? 'Restart every running map?' : 'Restart running core maps?',
                message: `Players on ${targets.map(map => friendlyServiceName(map.name)).join(', ')} will be disconnected while those maps restart. On-demand maps are excluded.`,
                confirmLabel: 'Restart maps',
                variant: 'danger',
                run: restartAll,
              });
            }} />
          </div>
        </div>
        <div className="contents xl:block xl:space-y-section">
          <HostPanel data={data} />
          <BackupPanel backups={backups} now={now} saving={saving} canOperate={operate} onBackup={backupNow} />
          <section className="glass-panel order-4 px-panel pb-panel pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Diagnostics</h2>
              <Shortcut href="/watchdog">Watchdog</Shortcut>
            </div>
            <p className="text-sm text-th-text-s">{impacted == null ? 'Availability history unavailable.' : `${impacted} ${impacted === 1 ? 'interruption' : 'interruptions'} in the last 24 hours`}</p>
            {director && operate && (
              <div className="mt-4 border-t border-th-border-m pt-4 text-sm">
                <p className="text-th-text-s">Missing from the game browser? Restart the Director to refresh your listing.</p>
                <button type="button" className="dune-button-muted mt-3 gap-2" disabled={!!busyService || restarting}
                  onClick={() => setPending({
                    title: 'Restart the Director?',
                    message: 'Players stay connected. The server listing may disappear for about a minute.',
                    confirmLabel: 'Restart Director',
                    run: () => serviceAction(director, 'restart'),
                  })}><RefreshCcw aria-hidden="true" className="size-4" />Restart Director</button>
              </div>
            )}
          </section>
        </div>
      </div>
      <ConfirmDialog
        open={!!pending}
        title={pending?.title ?? ''}
        message={pending?.message ?? ''}
        confirmLabel={pending?.confirmLabel}
        variant={pending?.variant}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          const run = pending?.run;
          setPending(null);
          if (run) void run();
        }}
      />
    </div>
  );
}
