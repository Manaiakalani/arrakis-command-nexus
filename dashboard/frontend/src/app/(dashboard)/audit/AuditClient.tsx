'use client';

import { WindowedItems } from '@/components/WindowedItems';

import { PageTitle } from '@/components/Workspace';
import { useState } from 'react';
import useSWR from 'swr';
import { ChevronLeft, ChevronRight, Download, Filter, RefreshCw } from 'lucide-react';

import { useToast } from '@/components/ToastProvider';

interface AuditEntry {
  id: number;
  action: string;
  details: Record<string, unknown>;
  performed_by: string;
  created_at: string | null;
}

const ACTION_LABELS: Record<string, string> = {
  player_login: 'Player Login',
  player_logout: 'Player Logout',
  player_kick: 'Player Kicked',
  player_ban_add: 'Player Banned',
  player_ban_remove: 'Ban Removed',
  allowlist_add: 'Allowlist Add',
  allowlist_remove: 'Allowlist Remove',
  item_grant: 'Item Granted',
  solari_grant: 'Solari Granted',
  teleport: 'Teleport',
  character_update: 'Character Update',
  health_set: 'Health Set',
  config_update: 'Config Changed',
  config_drift_accept: 'Drift Accepted',
  backup_create: 'Backup Created',
  backup_restore: 'Backup Restored',
  announcement_send: 'Announcement Sent',
  discord_webhook_add: 'Webhook Added',
};

const ACTION_COLORS: Record<string, string> = {
  player_login: 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border-emerald-500/30',
  player_logout: 'bg-slate-500/20 text-slate-700 dark:text-slate-300 border-slate-500/30',
  player_kick: 'bg-red-500/20 text-red-800 dark:text-red-300 border-red-500/30',
  player_ban_add: 'bg-red-500/20 text-red-800 dark:text-red-300 border-red-500/30',
  player_ban_remove: 'bg-green-500/20 text-green-800 dark:text-green-300 border-green-500/30',
  allowlist_add: 'bg-blue-500/20 text-blue-800 dark:text-blue-300 border-blue-500/30',
  item_grant: 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/30',
  solari_grant: 'bg-yellow-500/20 text-yellow-700 dark:text-yellow-300 border-yellow-500/30',
  teleport: 'bg-purple-500/20 text-purple-700 dark:text-purple-300 border-purple-500/30',
  config_update: 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border-cyan-500/30',
};

const CATEGORY_LABELS: Record<string, string> = {
  player: 'Player Actions',
  character: 'Character Actions',
  config: 'Config Changes',
  system: 'System Actions',
};

const PAGE_SIZE = 25;

function formatDate(iso: string | null): string {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  return d.toLocaleString();
}

function formatDetails(details: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(details)) {
    if (k === 'changes' && typeof v === 'object' && v) {
      const changes = v as Record<string, unknown>;
      const keys = Object.keys(changes);
      parts.push(`${keys.length} setting${keys.length !== 1 ? 's' : ''} changed`);
    } else {
      parts.push(`${k}: ${String(v)}`);
    }
  }
  return parts.join(' | ');
}

interface AuditClientProps {
  initialEntries: AuditEntry[];
  initialTotal: number;
  initialSummary: Record<string, number>;
}

export default function AuditClient({
  initialEntries,
  initialTotal,
  initialSummary,
}: AuditClientProps) {
  const { toast } = useToast();
  const [browse, setBrowse] = useState(false);
  const limit = browse ? 250 : PAGE_SIZE;
  const [offset, setOffset] = useState(0);
  const [category, setCategory] = useState<string>('');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const isFirstPage = !browse && offset === 0 && category === '';

  const { data: auditData, error: auditError, isLoading: loading, mutate: mutateAudit } = useSWR(
    ['audit', offset, category, limit],
    async () => {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(offset),
      });
      if (category) params.set('category', category);
      const res = await fetch(`/api/v1/audit?${params}`);
      if (!res.ok) throw new Error('Failed to load audit trail');
      return res.json() as Promise<{ entries: AuditEntry[]; total: number }>;
    },
    {
      fallbackData: isFirstPage ? { entries: initialEntries, total: initialTotal } : undefined,
      keepPreviousData: false,
    },
  );
  const { data: summary = initialSummary, error: summaryError, mutate: mutateSummary } = useSWR(
    'audit/summary',
    async () => {
      const res = await fetch('/api/v1/audit/summary');
      if (!res.ok) throw new Error('Failed to load audit summary');
      const data = await res.json();
      return (data.by_action ?? {}) as Record<string, number>;
    },
    {
      fallbackData: initialSummary,
    },
  );
  const entries = auditData?.entries ?? [];
  const total = auditData?.total ?? 0;

  const handleExport = (format: 'csv' | 'json') => {
    const params = new URLSearchParams({ fmt: format });
    if (category) params.set('category', category);
    const url = `/api/v1/audit/export?${params}`;
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-trail.${format}`;
    fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error('Export failed');
        return r.blob();
      })
      .then((blob) => {
        link.href = URL.createObjectURL(blob);
        link.click();
        URL.revokeObjectURL(link.href);
      })
      .catch(() => toast('Export failed', 'error'));
  };

  const totalPages = Math.ceil(total / limit);
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <div className="space-y-section">
      <PageTitle title="Audit Trail" hint="Trace administrator actions, configuration changes and player events.">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button"
            onClick={() => handleExport('csv')}
            className="dune-button-muted flex items-center gap-2"
          >
            <Download aria-hidden="true" className="h-4 w-4" />
            CSV
          </button>
          <button type="button"
            onClick={() => handleExport('json')}
            className="dune-button-muted flex items-center gap-2"
          >
            <Download aria-hidden="true" className="h-4 w-4" />
            JSON
          </button>
          <button type="button"
            onClick={() => { void mutateAudit(); void mutateSummary(); }}
            className="dune-button-muted flex items-center gap-2"
          >
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Refresh
          </button>
        </div>
      </PageTitle>

      {summaryError && <p role="alert">Summary unavailable. Select Refresh to try again.</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Object.entries(CATEGORY_LABELS).map(([cat, label]) => {
          const catActions = {
            player: ['player_login', 'player_logout', 'player_kick', 'player_ban_add', 'player_ban_remove', 'allowlist_add', 'allowlist_remove'],
            character: ['item_grant', 'solari_grant', 'teleport', 'character_update', 'health_set'],
            config: ['config_update', 'config_drift_accept'],
            system: ['backup_create', 'backup_restore', 'announcement_send', 'discord_webhook_add'],
          }[cat] ?? [];
          const count = catActions.reduce((sum, a) => sum + (summary[a] ?? 0), 0);
          return (
            <button type="button"
              key={cat}
              aria-pressed={category === cat}
              onClick={() => { setCategory(category === cat ? '' : cat); setOffset(0); }}
              className={`rounded-xl border p-4 text-left transition-colors ${
                category === cat
                  ? 'border-amber-500/50 bg-amber-500/10'
                  : 'border-th-border/50 bg-th-surface-s/40 hover:bg-th-surface/70'
              }`}
            >
              <p className="text-xs text-th-text-m">{label}</p>
              <p className="text-2xl font-bold text-th-text">{summaryError ? '—' : count}</p>
            </button>
          );
        })}
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-th-text-m">
        <Filter aria-hidden="true" className="h-4 w-4" />
        <span>
          {category ? `Filtered: ${CATEGORY_LABELS[category] ?? category}` : 'All events'}
        </span>
        {category && <button type="button" className="dune-button-muted" onClick={() => { setCategory(''); setOffset(0); setExpandedId(null); }}>Clear filter</button>}
        <button type="button" className="dune-button-muted" aria-pressed={browse}
          onClick={() => { setBrowse(!browse); setOffset(0); setExpandedId(null); }}>
          {browse ? 'Use 25-row table' : 'Browse 250 at a time'}
        </button>
        <span className="ml-auto">{auditError ? 'Unavailable' : `${total} total entries`}</span>
      </div>

      {/* Table */}
      <div className="glass-panel overflow-x-auto">
        {auditError ? (
          <p role="alert" className="p-8 text-center">Couldn’t load audit entries. Select Refresh to try again.</p>
        ) : loading ? (
          <div className="p-8 text-center text-th-text-m">Loading audit trail…</div>
        ) : entries.length === 0 ? (
          <div className="p-8 text-center text-th-text-m">No audit entries found</div>
        ) : browse ? (
          <div className="p-panel">
            <WindowedItems key={offset + category} items={entries} label="Audit entries" className="grid gap-2"
              render={entry => <div key={entry.id} className="border-b border-th-border-m py-2 wrap-anywhere">
                <button type="button" className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-2 text-left"
                  aria-expanded={entry.id === expandedId} onClick={() => setExpandedId(expandedId === entry.id ? null : entry.id)}>
                  <span className="font-medium text-th-accent">{ACTION_LABELS[entry.action] ?? entry.action}</span>
                  <span className="text-th-text-s">{formatDate(entry.created_at)} · {entry.performed_by}</span>
                </button>
                {entry.id === expandedId ? <pre className="whitespace-pre-wrap text-xs">{JSON.stringify(entry.details, null, 2)}</pre>
                  : <p className="truncate text-th-text-m">{formatDetails(entry.details)}</p>}
              </div>} />
          </div>
        ) : (
          <table className="record-table w-full text-sm">
            <thead>
              <tr className="border-b border-th-border/50 text-th-text-m">
                <th scope="col" className="px-4 py-3 text-left font-medium">Time</th>
                <th scope="col" className="px-4 py-3 text-left font-medium">Action</th>
                <th scope="col" className="px-4 py-3 text-left font-medium">Details</th>
                <th scope="col" className="px-4 py-3 text-left font-medium">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-th-border-m/50">
              {entries.map((e) => (
                <tr
                  key={e.id}
                  onClick={() => setExpandedId(expandedId === e.id ? null : e.id)}
                  className="hover:bg-th-surface-s/50 cursor-pointer transition-colors"
                >
                  <td data-field="Time" className="px-4 py-3 text-th-text-m whitespace-nowrap">
                    {formatDate(e.created_at)}
                  </td>
                  <td data-field="Action" className="px-4 py-3">
                    <button
                      type="button"
                      aria-expanded={expandedId === e.id}
                      className={`min-h-11 rounded-md border px-2 py-0.5 text-xs font-medium ${
                        ACTION_COLORS[e.action] ?? 'bg-th-surface-s/30 text-th-text-s border-th-border/30'
                      }`}
                    >
                      {ACTION_LABELS[e.action] ?? e.action}
                    </button>
                  </td>
                  <td data-field="Details" className="px-4 py-3 text-th-text-s max-w-md">
                    {expandedId === e.id ? (
                      <pre className="whitespace-pre-wrap text-xs text-th-text-s bg-th-bg-s/60 rounded p-2 mt-1">
                        {JSON.stringify(e.details, null, 2)}
                      </pre>
                    ) : (
                      <span className="truncate block max-w-md">{formatDetails(e.details)}</span>
                    )}
                  </td>
                  <td data-field="By" className="px-4 py-3 text-th-text-m whitespace-nowrap">
                    {e.performed_by}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {!auditError && totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-th-text-m">
          <button type="button"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}
            className="dune-button-muted flex items-center gap-1 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" /> Previous
          </button>
          <span>
            {browse ? 'Batch' : 'Page'} {currentPage} of {totalPages}
          </span>
          <button
            type="button"
            disabled={offset + limit >= total}
            onClick={() => setOffset(offset + limit)}
            className="dune-button-muted flex items-center gap-1 disabled:opacity-30 disabled:cursor-not-allowed"
          >
            Next <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
