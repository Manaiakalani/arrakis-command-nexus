'use client';

import { useAccess } from '@/components/RoleAccess';

import { PageTitle, Readings } from '@/components/Workspace';
import { ShieldAlert, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { ApiError } from '@/components/ApiError';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Skeleton, TableSkeleton } from '@/components/Skeleton';
import { useToast } from '@/components/ToastProvider';
import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';
import type { ChatGuardViolation } from '@/lib/types';

const violationLabels: Record<ChatGuardViolation['type'], string> = {
  consecutive_duplicate: 'Duplicate spam',
  rate_limit: 'Rate limit',
  pattern_match: 'Pattern match',
};

export default function ModerationPage() {
  const { edit } = useAccess();
  const { toast } = useToast();
  const settings = useApiSWR('api/moderation/settings', () => apiClient.getChatGuardSettings(), { refreshInterval: 15_000 });
  const violations = useApiSWR('api/moderation/violations', () => apiClient.getChatGuardViolations(), { refreshInterval: 10_000, initialData: [] });

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  const handleClear = () => {
    setConfirmClearOpen(true);
  };

  const confirmClear = async () => {
    setConfirmClearOpen(false);
    try {
      await apiClient.clearChatGuardViolations();
      await Promise.all([settings.refetch(), violations.refetch()]);
      toast('Chat guard violations cleared.', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to clear violations.';
      toast(`Failed to clear violations: ${message}`, 'error');
    }
  };

  const isLoading = settings.loading && !settings.data;

  if (isLoading) {
    return <ModerationPageSkeleton />;
  }

  return (
    <div className="space-y-section">
      <PageTitle title="Chat Guard" hint="Review spam limits and recent enforcement activity." />
        <ApiError title="Couldn’t refresh Chat Guard settings" error={settings.error} onRetry={settings.refetch} />
      {settings.data && <Readings items={[
        ['Protection', settings.data.enabled ? 'Enabled' : 'Disabled'],
        ['Duplicate limit', settings.data.maxConsecutive + ' messages'],
        ['Rate limit', settings.data.rateMaxMessages + ' / ' + settings.data.rateWindowSeconds + 's'],
        ['Auto kick', settings.data.autoKick ? 'On' : 'Off'],
        ['Violations', settings.data.totalViolations ?? violations.data?.length],
      ]} />}

      <div className="glass-panel overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-th-border-m/80 p-panel sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="inline-flex items-center gap-2 text-xl font-semibold text-th-text"><ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-300" /> Recent Violations</h2>
          </div>
          <button type="button" className="dune-button-muted" disabled={!edit || !!violations.error || !violations.data?.length} onClick={handleClear}>
            <Trash2 aria-hidden="true" className="mr-2 h-4 w-4" /> Clear violations
          </button>
        </div>

        {violations.error ? (
          <ApiError title="Couldn’t load violations" error={violations.error} onRetry={violations.refetch} />
        ) : violations.loading ? (
          <p role="status" className="p-panel">Loading violations…</p>
        ) : (violations.data ?? []).length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 px-panel py-7 sm:py-9 text-center">
            <ShieldAlert aria-hidden="true" className="h-10 w-10 text-emerald-700 dark:text-emerald-300" />
            <div>
              <h3 className="text-lg font-semibold text-th-text">No spam violations</h3>
              <p className="mt-2 max-w-xl text-th-text-m">{settings.data?.enabled ? 'Chat Guard is monitoring player messages.' : 'No violations have been recorded.'}</p>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="record-table min-w-full divide-y divide-th-border-m/80 text-sm">
              <thead className="bg-th-bg/50 text-left text-xs tracking-wide text-th-text-m">
                <tr>
                  <th scope="col" className="px-panel py-3 font-medium">Player</th>
                  <th scope="col" className="px-panel py-3 font-medium">Type</th>
                  <th scope="col" className="px-panel py-3 font-medium">Message</th>
                  <th scope="col" className="px-panel py-3 font-medium">Action</th>
                  <th scope="col" className="px-panel py-3 font-medium">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-th-border-m/70 text-th-text-s">
                {(violations.data ?? []).map((violation) => (
                  <tr key={`${violation.steamId}-${violation.timestamp}-${violation.type}`}>
                    <td data-field="Player" className="px-panel py-3">
                      <div className="font-medium text-th-text">{violation.playerName || violation.steamId}</div>
                      <div className="mt-1 text-xs text-th-text-m">{violation.steamId}</div>
                    </td>
                    <td data-field="Type" className="px-panel py-3 text-th-text-s">{violationLabels[violation.type] ?? violation.type}</td>
                    <td data-field="Message" className="px-panel py-3 text-th-text-s">{violation.message}</td>
                    <td data-field="Action" className="px-panel py-3">
                      <span className="rounded-full border border-amber-500/20 bg-amber-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] text-amber-700 dark:text-amber-200">
                        {violation.action}
                      </span>
                    </td>
                    <td data-field="Time" className="px-panel py-3 text-th-text-m">{new Date(violation.timestamp).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirmClearOpen}
        title="Clear Violations"
        message="Clear all chat guard violations? This action cannot be undone."
        confirmLabel="Clear All"
        variant="danger"
        onConfirm={() => void confirmClear()}
        onCancel={() => setConfirmClearOpen(false)}
      />
    </div>
  );
}

function ModerationPageSkeleton() {
  return (
    <div className="space-y-section">
      <div className="glass-panel overflow-hidden">
        <div className="border-b border-th-border-m/80 p-panel">
          <Skeleton className="h-3 w-28" />
          <div className="mt-2 flex items-center gap-3">
            <Skeleton className="h-11 w-11 rounded-2xl" />
            <div className="space-y-2">
              <Skeleton className="h-8 w-32" />
              <Skeleton className="h-4 w-64" />
            </div>
          </div>
        </div>
        <div className="grid gap-4 p-panel md:grid-cols-2 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="rounded-3xl border border-th-border-m/80 bg-th-bg/60 p-4 space-y-3">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-8 w-24" />
            </div>
          ))}
        </div>
      </div>
      <TableSkeleton rows={6} />
    </div>
  );
}
