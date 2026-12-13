'use client';

import { useAccess } from '@/components/RoleAccess';

import { ArchiveRestore, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import type { BackupEntry } from '@/lib/types';

interface BackupListProps {
  backups: BackupEntry[];
  historyUnavailable?: boolean;
  onCreate: (scope: string) => Promise<void> | void;
  onRestore: (id: string) => Promise<void> | void;
  onDelete: (id: string) => Promise<void> | void;
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

type PendingAction = { type: 'restore' | 'delete'; id: string; name: string } | null;

export function BackupList({ backups, historyUnavailable, onCreate, onRestore, onDelete }: BackupListProps) {
  const { operate } = useAccess();
  const [scope, setScope] = useState('full');
  const [pendingAction, setPendingAction] = useState<PendingAction>(null);

  return (
    <div className="glass-panel overflow-hidden">
      <div className="flex flex-col gap-4 border-b border-th-border-m/80 p-panel sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-lg font-semibold text-th-text">Backup inventory</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={scope} onChange={(event) => setScope(event.target.value)} className="dune-input w-full sm:min-w-[180px] sm:w-auto" aria-label="Backup scope">
            <option value="full">Full backup</option>
            <option value="configs">Configs only</option>
            <option value="save-data">Save data</option>
            <option value="database">Database</option>
          </select>
          <button disabled={!operate} type="button" onClick={() => void onCreate(scope)} className="dune-button w-full sm:w-auto">
            <Plus className="mr-2 h-4 w-4" /> Create backup
          </button>
        </div>
      </div>
      {!historyUnavailable && backups.length === 0 && (
        <p className="px-panel py-7 text-center text-sm leading-6 sm:py-9 text-th-text-m">No backups yet. Create a snapshot before making server changes.</p>
      )}
      {!historyUnavailable && backups.length > 0 && <div role="region" aria-label="Backup snapshots" tabIndex={0} className="min-w-0 overflow-x-auto">
        <table className="record-table min-w-full divide-y divide-th-border-m text-left text-sm">
          <thead className="bg-th-surface-s/50 text-xs tracking-wide text-th-text-m">
            <tr>
              <th scope="col" className="px-panel py-3 font-medium">Name</th>
              <th scope="col" className="px-panel py-3 font-medium">Date</th>
              <th scope="col" className="px-panel py-3 font-medium">Size</th>
              <th scope="col" className="px-panel py-3 font-medium">Scope</th>
              <th scope="col" className="px-panel py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-th-border-m/80">
            {backups.map((backup) => (
              <tr key={backup.id} className="transition-colors hover:bg-th-surface-s/50">
                <td data-field="Name" className="px-panel py-3 text-th-text">{backup.name}</td>
                <td data-field="Date" className="px-panel py-3 tabular-nums text-th-text-s">{new Date(backup.createdAt).toLocaleString()}</td>
                <td data-field="Size" className="px-panel py-3 tabular-nums text-th-text-s">{formatBytes(backup.sizeBytes)}</td>
                <td data-field="Scope" className="px-panel py-3 text-th-text-s capitalize">{backup.scope}</td>
                <td data-field="Actions" className="px-panel py-3">
                  <div className="flex flex-wrap gap-2">
                    <button disabled={!operate} type="button" className="dune-button-muted px-3 py-2 text-xs" onClick={() => setPendingAction({ type: 'restore', id: backup.id, name: backup.name })}>
                      <ArchiveRestore className="mr-1.5 h-3.5 w-3.5" /> Restore
                    </button>
                    <button disabled={!operate} type="button" className="dune-button-muted px-3 py-2 text-xs text-red-700 dark:text-red-300" onClick={() => setPendingAction({ type: 'delete', id: backup.id, name: backup.name })}>
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>}

      <ConfirmDialog
        open={pendingAction?.type === 'restore'}
        title="Restore Backup"
        message={'Restore “' + pendingAction?.name + '”? This will overwrite current data.'}
        variant="danger"
        confirmLabel="Restore"
        onConfirm={() => { if (pendingAction?.type === 'restore') void onRestore(pendingAction.id); setPendingAction(null); }}
        onCancel={() => setPendingAction(null)}
      />
      <ConfirmDialog
        open={pendingAction?.type === 'delete'}
        title="Delete Backup"
        message={'Delete “' + pendingAction?.name + '”? This action cannot be undone.'}
        confirmLabel="Delete"
        variant="danger"
        onConfirm={() => { if (pendingAction?.type === 'delete') void onDelete(pendingAction.id); setPendingAction(null); }}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  );
}