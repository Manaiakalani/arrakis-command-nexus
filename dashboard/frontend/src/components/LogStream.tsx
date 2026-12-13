'use client';

import { Search, Wifi, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { List, useListRef } from 'react-window';
import type { RowComponentProps } from 'react-window';

import { Modal } from '@/components/Modal';
import { apiClient } from '@/lib/api';
import { useSSE } from '@/hooks/useSSE';
import { useNow } from '@/lib/now';
import type { LogEvent, Severity } from '@/lib/types';
import { cn, friendlyServiceName } from '@/lib/utils';

const severityClasses: Record<Severity, string> = {
  ERROR: 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
  WARN: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-200',
  INFO: 'border-sky-500/30 bg-sky-500/10 text-sky-800 dark:text-sky-300',
  DEBUG: 'border-th-border bg-th-surface text-th-text-s',
};

const ROW_HEIGHT = 44;
const MAX_BUFFER = 2000;

function parseLogEvent(raw: unknown): LogEvent {
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return {
        id: `${Date.now()}-${Math.random()}`,
        timestamp: new Date().toISOString(),
        service: 'gateway',
        level: (raw as string).includes('ERROR') ? 'ERROR' : (raw as string).includes('WARN') ? 'WARN' : 'INFO',
        message: raw as string,
      };
    }
  }

  const parsed = raw as Partial<LogEvent>;
  return {
    id: parsed.id ?? `${Date.now()}-${Math.random()}`,
    timestamp: parsed.timestamp ?? new Date().toISOString(),
    service: parsed.service ?? 'gateway',
    level: parsed.level ?? 'INFO',
    message: parsed.message ?? String(raw),
  };
}

interface LogStreamProps {
  endpoint: string;
  selectedService?: string;
  onServiceChange?: (service: string) => void;
  services?: string[];
  externalSearch?: string;
  timeRangeMs?: number;
}

interface LogRowProps {
  messages: LogEvent[];
  compact: boolean;
  inspect: (entry: LogEvent) => void;
}

function LogRow({ index, style, messages, compact, inspect, ariaAttributes }: RowComponentProps<LogRowProps>) {
  const entry = messages[index];
  return (
    <div style={style} {...ariaAttributes}>
      <button type="button" onClick={() => inspect(entry)} aria-haspopup="dialog"
        className={cn('dune-focus grid h-full w-full items-center gap-x-2 border-b border-th-border-m/40 px-2 text-left hover:bg-th-surface-s',
          compact ? 'grid-cols-[auto_auto_minmax(0,1fr)] py-1' : 'grid-cols-[6.5rem_4rem_8rem_minmax(0,1fr)]')}>
        <span className="whitespace-nowrap tabular-nums text-th-text-m">{new Date(entry.timestamp).toLocaleTimeString()}</span>
        <span className={cn('rounded border px-1 py-0.5 text-center text-[10px] font-bold uppercase', severityClasses[entry.level])}>{entry.level}</span>
        <span className="truncate text-th-text-m">{friendlyServiceName(entry.service)}</span>
        <span className={cn('truncate text-th-text-s', compact && 'col-span-full')}>{entry.message}</span>
      </button>
    </div>
  );
}

export function LogStream({ endpoint, selectedService: controlledService, onServiceChange, services, externalSearch, timeRangeMs }: LogStreamProps) {
  const now = useNow(10_000);
  const [uncontrolledService, setUncontrolledService] = useState('all');
  const [query, setQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [seedLogs, setSeedLogs] = useState<LogEvent[]>([]);
  const [sseMessages, setSseMessages] = useState<LogEvent[]>([]);
  const listRef = useListRef(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [selectedEntry, inspect] = useState<LogEvent | null>(null);
  const [listHeight, setListHeight] = useState(500);

  const handleEvent = useCallback((event: { type: string; data: unknown }) => {
    const logEvent = parseLogEvent(event.data);
    setSseMessages((prev) => [...prev, logEvent].slice(-MAX_BUFFER));
  }, []);

  const { status } = useSSE(endpoint, { onEvent: handleEvent });
  const selectedService = controlledService ?? uncontrolledService;

  // Measure container height for the virtual list
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const height = entries[0]?.contentRect.height;
      if (height) setListHeight(height);
      if (entries[0]) setCompact(entries[0].contentRect.width < 600);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Fetch initial log tail on mount
  const [historyStatus, setHistoryStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current) return;
    seeded.current = true;
    const fetchInitial = async () => {
      try {
        const containers = await apiClient.getServices();
        const running = containers.filter((s) => s.status === 'healthy' || s.status === 'starting').map((s) => s.name);
        let failed = 0;
        const results = await Promise.all(
          running.slice(0, 10).map(async (svc) => {
            try {
              const data = await apiClient.getServiceLogs(svc, 50);
              return (data.entries ?? []).map((e: Record<string, string>) => ({
                id: `seed-${svc}-${Math.random()}`,
                timestamp: e.timestamp ?? new Date().toISOString(),
                service: svc,
                level: (e.severity ?? 'INFO') as Severity,
                message: e.message ?? '',
              }));
            } catch {
              failed++;
              return [];
            }
          }),
        );
        const all = results.flat().sort((a, b) => a.timestamp.localeCompare(b.timestamp));
        setSeedLogs(all);
        setHistoryStatus(failed && failed === results.length ? 'failed' : 'ready');
      } catch {
        setHistoryStatus('failed');
      }
    };
    void fetchInitial();
  }, []);

  const allMessages = useMemo(() => {
    const sseIds = new Set(sseMessages.map((m) => m.id));
    const deduped = seedLogs.filter((s) => !sseIds.has(s.id));
    return [...deduped, ...sseMessages];
  }, [seedLogs, sseMessages]);

  const availableServices = useMemo(() => {
    const fromStream = Array.from(new Set(allMessages.map((message) => message.service)));
    return ['all', ...(services ?? fromStream)];
  }, [allMessages, services]);

  const visibleMessages = useMemo(() => {
    const combinedQuery = (externalSearch || query).toLowerCase();
    const cutoff = timeRangeMs && timeRangeMs > 0 ? now - timeRangeMs : 0;
    return allMessages.filter((message) => {
      const matchesService = selectedService === 'all' || message.service === selectedService;
      const matchesQuery = combinedQuery.length === 0 || `${message.message} ${message.service}`.toLowerCase().includes(combinedQuery);
      const matchesTime = cutoff === 0 || new Date(message.timestamp).getTime() >= cutoff;
      return matchesService && matchesQuery && matchesTime;
    });
  }, [allMessages, query, externalSearch, timeRangeMs, selectedService, now]);

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    if (selectedEntry || !autoScroll || !listRef.current || visibleMessages.length === 0) return;
    listRef.current.scrollToRow({ index: visibleMessages.length - 1, align: 'end' });
  }, [autoScroll, visibleMessages.length, listRef, selectedEntry, compact]);

  const setService = useCallback((service: string) => {
    onServiceChange?.(service);
    if (!onServiceChange) {
      setUncontrolledService(service);
    }
  }, [onServiceChange]);

  return (
    <div className="glass-panel overflow-hidden">
      {selectedEntry && (
        <Modal labelledBy="log-entry-title" onCancel={() => inspect(null)}>
          <div className="glass-panel w-full max-w-2xl p-panel [overflow-wrap:anywhere]">
            <h3 id="log-entry-title" className="text-lg font-semibold">{selectedEntry.service}</h3>
            <p className="mt-1 text-sm text-th-text-m">{selectedEntry.level} · {new Date(selectedEntry.timestamp).toLocaleString()}</p>
            <pre className="my-5 max-h-[50dvh] overflow-y-auto whitespace-pre-wrap rounded-lg bg-th-bg p-3 text-sm">{selectedEntry.message}</pre>
            <button type="button" className="dune-button-muted" onClick={() => inspect(null)}>Close</button>
          </div>
        </Modal>
      )}
      <div className="border-b border-th-border-m/80 p-panel">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {availableServices.map((service) => (
              <button
                key={service}
                type="button"
                aria-pressed={selectedService === service}
                onClick={() => setService(service)}
                className={cn(
                  'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-3 text-xs font-semibold transition-[color,background-color,border-color] dune-focus',
                  selectedService === service
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-200'
                    : 'border-th-border bg-th-surface-s/70 text-th-text-m hover:text-th-text-s',
                )}
              >
                {service === 'all' ? 'All' : friendlyServiceName(service)}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {externalSearch == null ? (
            <div className="relative w-full sm:min-w-[260px] sm:flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-th-text-m" />
              <input value={query} onChange={(event) => setQuery(event.target.value)} className="dune-input pl-11" placeholder="Search logs&#x2026;" aria-label="Search logs" name="log-search" autoComplete="off" spellCheck={false} />
            </div>
            ) : null}
            <label className="inline-flex items-center gap-2 rounded-full border border-th-border bg-th-surface-s/70 px-3 py-2 text-xs text-th-text-s">
              <input type="checkbox" checked={autoScroll} onChange={(event) => setAutoScroll(event.target.checked)} className="accent-amber-400" />
              Auto-scroll
            </label>
            <div className="inline-flex items-center gap-2 rounded-full border border-th-border bg-th-surface-s/70 px-3 py-2 text-xs text-th-text-s" role="status" aria-label={`Stream ${status}`}>
              {status === 'open' ? <Wifi className="h-3.5 w-3.5 text-emerald-400" /> : <WifiOff className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />}
              {status}
            </div>
          </div>
        </div>
      </div>
      <div ref={containerRef} className="h-[70vh] min-h-[400px] bg-th-bg/90 font-mono text-[13px] leading-relaxed" aria-label="Service log entries">
        {visibleMessages.length > 0 ? (
          <List
            listRef={listRef}
            style={{ height: listHeight, width: '100%' }}
            rowCount={visibleMessages.length}
            rowHeight={compact ? 64 : ROW_HEIGHT}
            rowComponent={LogRow}
            rowProps={{ messages: visibleMessages, compact, inspect }}
            overscanCount={20}
          />
        ) : (
          <div className="flex min-h-[320px] items-center justify-center p-panel text-center text-th-text-m">
            <span role="status">
              {allMessages.length ? 'No matching log events.'
                : historyStatus === 'loading' ? 'Loading initial logs…'
                : historyStatus === 'failed' ? 'Log history unavailable. Check service connectivity.'
                : status === 'open' ? 'Waiting for log events…' : 'No history available. Live stream disconnected.'}
            </span>
          </div>
        )}
      </div>
      <div className="flex items-center justify-between border-t border-th-border-m/80 px-4 py-2 text-xs text-th-text-m">
        <span>{visibleMessages.length} entries</span>
        <span>{allMessages.length} total in buffer</span>
      </div>
    </div>
  );
}