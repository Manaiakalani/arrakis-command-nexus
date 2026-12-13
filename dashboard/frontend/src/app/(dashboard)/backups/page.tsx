'use client';

import { useNavigationGuard } from '@/hooks/useNavigationGuard';
import { useAccess } from '@/components/RoleAccess';

import { PageTitle, Readings } from '@/components/Workspace';
import { Database, Save } from 'lucide-react';
import { useState } from 'react';

import { ApiError } from '@/components/ApiError';
import { BackupList } from '@/components/BackupList';
import { Skeleton, TableSkeleton } from '@/components/Skeleton';
import { useToast } from '@/components/ToastProvider';
import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';
import type { BackupSchedule } from '@/lib/types';

const DEFAULT_SCHEDULE: BackupSchedule = {
  enabled: false,
  intervalHours: 24,
  retentionDays: 7,
  lastRunAt: null,
  nextRunAt: null,
};

function formatDate(value?: string | null, fallback = 'Never') {
  return value ? new Date(value).toLocaleString() : fallback;
}

export default function BackupsPage() {
  const { operate } = useAccess();
  const { toast } = useToast();
  const backups = useApiSWR('api/backups', () => apiClient.getBackups(), { refreshInterval: 15000, initialData: [] });
  const scheduleApi = useApiSWR('api/backups/schedule', () => apiClient.getBackupSchedule(), { refreshInterval: 15000, initialData: DEFAULT_SCHEDULE });
  const [draft, setDraft] = useState<BackupSchedule | null>(null);
  useNavigationGuard(draft !== null);
  const schedule = draft ?? scheduleApi.data ?? DEFAULT_SCHEDULE;
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState<string | null>(null);

  const totalSize = (backups.data ?? []).reduce((sum, backup) => sum + backup.sizeBytes, 0);
  const isLoading = backups.loading || scheduleApi.loading;

  if (isLoading) {
    return <BackupsPageSkeleton />;
  }

  return (
    <div className="space-y-section">
      <PageTitle title="Backups" hint="Create a snapshot before maintenance or restore an earlier server state." />
      {backups.error ? (
        <ApiError title="Couldn’t refresh backup history" error={backups.error} onRetry={backups.refetch} />
      ) : <Readings items={[
        ['Snapshots', backups.data?.length],
        ['Storage used', (totalSize / 1024 / 1024 / 1024).toFixed(2) + ' GB'],
        ['Saved schedule', scheduleApi.data ? (scheduleApi.data.enabled ? 'Enabled' : 'Disabled') : '—'],
      ]} />}
      <BackupList
        historyUnavailable={!!backups.error}
        backups={backups.data ?? []}
        onCreate={async (scope) => {
          try {
            await apiClient.createBackup(scope);
            await backups.refetch();
            await scheduleApi.refetch();
            toast('Backup created successfully.', 'success');
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Backup creation failed.';
            toast(`Failed to create backup: ${message}`, 'error');
          }
        }}
        onRestore={async (id) => {
          try {
            await apiClient.restoreBackup(id);
            toast('Backup restored successfully.', 'success');
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Restore failed.';
            toast(`Failed to restore backup: ${message}`, 'error');
          }
        }}
        onDelete={async (id) => {
          try {
            await apiClient.deleteBackup(id);
            await backups.refetch();
            toast('Backup deleted successfully.', 'success');
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Delete failed.';
            toast(`Failed to delete backup: ${message}`, 'error');
          }
        }}
      />
      {scheduleApi.error ? (
        <ApiError title="Couldn’t load the backup schedule" error={scheduleApi.error} onRetry={scheduleApi.refetch} />
      ) : <div className="glass-panel p-panel">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="section-title">Schedule configuration</p>
            <h2 className="mt-1 inline-flex items-center gap-2 text-xl font-semibold text-th-text"><Database aria-hidden="true" className="h-5 w-5 text-amber-600 dark:text-amber-300" /> Automated backups</h2>
            <p className="mt-2 text-sm text-th-text-m">Create scheduled recovery points and prune snapshots older than your retention window.</p>
          </div>
          <button
            type="button"
            className="dune-button-muted" disabled={!operate}
            onClick={() => {
              setScheduleMessage(null);
              setDraft({ ...schedule, enabled: !schedule.enabled });
            }}
          >
            <Database aria-hidden="true" className="mr-2 h-4 w-4" /> {schedule.enabled ? 'Disable scheduling' : 'Enable scheduling'}
          </button>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-th-border/70 bg-th-surface-s/60 p-4 text-sm text-th-text-s">
            <p className="text-xs uppercase tracking-[0.2em] text-th-text-m">Status</p>
            <p className="mt-2 text-lg font-semibold text-th-text">{schedule.enabled ? 'Enabled' : 'Disabled'}</p>
          </div>
          <div className="rounded-2xl border border-th-border/70 bg-th-surface-s/60 p-4 text-sm text-th-text-s">
            <p className="text-xs uppercase tracking-[0.2em] text-th-text-m">Interval</p>
            <p className="mt-2 text-lg font-semibold text-th-text">Every {schedule.intervalHours} hour{schedule.intervalHours === 1 ? '' : 's'}</p>
          </div>
          <div className="rounded-2xl border border-th-border/70 bg-th-surface-s/60 p-4 text-sm text-th-text-s">
            <p className="text-xs uppercase tracking-[0.2em] text-th-text-m">Last run</p>
            <p className="mt-2 text-sm font-medium text-th-text">{formatDate(schedule.lastRunAt)}</p>
          </div>
          <div className="rounded-2xl border border-th-border/70 bg-th-surface-s/60 p-4 text-sm text-th-text-s">
            <p className="text-xs uppercase tracking-[0.2em] text-th-text-m">Next run</p>
            <p className="mt-2 text-sm font-medium text-th-text">{formatDate(schedule.nextRunAt, 'Not scheduled')}</p>
          </div>
        </div>
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <label className="rounded-2xl border border-th-border/70 bg-th-surface-s/60 px-4 py-3 text-sm text-th-text-s">
            <span className="mb-2 block text-th-text">Interval (hours)</span>
            <input
              className="dune-input"
              min={1}
              type="number"
              value={schedule.intervalHours}
              onChange={(event) => {
                setScheduleMessage(null);
                setDraft({ ...schedule, intervalHours: Math.max(1, Number(event.target.value) || 1) });
              }}
            />
          </label>
          <label className="rounded-2xl border border-th-border/70 bg-th-surface-s/60 px-4 py-3 text-sm text-th-text-s">
            <span className="mb-2 block text-th-text">Retention (days)</span>
            <input
              className="dune-input"
              min={0}
              type="number"
              value={schedule.retentionDays}
              onChange={(event) => {
                setScheduleMessage(null);
                setDraft({ ...schedule, retentionDays: Math.max(0, Number(event.target.value) || 0) });
              }}
            />
          </label>
        </div>
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-th-text-m">{scheduleMessage ?? 'Save changes to apply the updated schedule immediately.'}</p>
          <button
            type="button"
            className="dune-button"
            disabled={!operate || savingSchedule}
            onClick={async () => {
              setSavingSchedule(true);
              try {
                const updated = await apiClient.updateBackupSchedule({
                  enabled: schedule.enabled,
                  intervalHours: schedule.intervalHours,
                  retentionDays: schedule.retentionDays,
                });
                scheduleApi.setData(updated);
                setDraft(null);
                setScheduleMessage('Backup schedule saved.');
                toast('Backup schedule saved.', 'success');
              } catch (error) {
                const message = error instanceof Error ? error.message : 'Failed to save backup schedule.';
                setScheduleMessage(message);
                toast(`Failed to save backup schedule: ${message}`, 'error');
              } finally {
                setSavingSchedule(false);
              }
            }}
          >
            <Save aria-hidden="true" className="mr-2 h-4 w-4" /> {savingSchedule ? 'Saving…' : 'Save schedule'}
          </button>
        </div>
      </div>}

    </div>
  );
}

function BackupsPageSkeleton() {
  return (
    <div className="space-y-section">
      <div className="glass-panel p-panel space-y-2">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-80" />
      </div>
      <div className="glass-panel p-panel space-y-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-2">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-8 w-52" />
            <Skeleton className="h-4 w-full max-w-2xl" />
          </div>
          <Skeleton className="h-11 w-40 rounded-xl" />
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="rounded-2xl border border-th-border/70 bg-th-surface-s/60 p-4 space-y-3">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-7 w-28" />
            </div>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 2 }).map((_, index) => (
            <div key={index} className="space-y-2 rounded-2xl border border-th-border/70 bg-th-surface-s/60 px-4 py-3">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-11 w-full rounded-xl" />
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-4 w-72" />
          <Skeleton className="h-11 w-32 rounded-xl" />
        </div>
      </div>
      <TableSkeleton rows={5} />
    </div>
  );
}
