'use client';

import { usePreference } from '@/hooks/usePreference';
import { useAccess } from '@/components/RoleAccess';

import { Building2, Car, Info, MapPin, RefreshCcw, Search, Square, Users } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useCallback, useMemo, useState } from 'react';

import { ApiError } from '@/components/ApiError';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { MapCardSkeleton } from '@/components/Skeleton';
import { useToast } from '@/components/ToastProvider';
import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';
import { cn, friendlyServiceName } from '@/lib/utils';

const HaggaBasinMap = dynamic(() => import('@/components/HaggaBasinMap').then((mod) => mod.HaggaBasinMap), {
  ssr: false,
  loading: () => <div role="status" aria-label="Loading map" className="aspect-square min-h-[70dvh] animate-pulse rounded-xl bg-th-surface/50" />,
});

const MapCard = dynamic(() => import('@/components/MapCard').then((mod) => mod.MapCard), {
  ssr: false,
  loading: () => <MapCardSkeleton />,
});

export default function MapsPage() {
  const { operate } = useAccess();
  const { toast } = useToast();
  const { data: maps = [], loading, refetch, error } = useApiSWR('api/maps', () => apiClient.getMaps(), { refreshInterval: 15000, initialData: [] });
  const { data: players = [], error: positionsError } = useApiSWR('api/players/positions', () => apiClient.getPlayerPositions(), { refreshInterval: 10000, initialData: [] });
  const bases = useApiSWR('api/bases', () => apiClient.getBases(), { refreshInterval: 30000, initialData: [] });
  const [busy, setBusy] = useState(false);
  const [single, setSingle] = useState<{ name: string; action: 'stop' | 'restart' } | null>(null);
  const [selectedMapVehicles, setSelectedMapVehicles] = useState<string | null>(null);
  const [pendingBulk, setPendingBulk] = useState<'restart' | 'stop' | null>(null);
  const vehicles = useApiSWR(
    selectedMapVehicles ? `api/vehicles/${selectedMapVehicles}` : null,
    () => selectedMapVehicles ? apiClient.getVehicles(selectedMapVehicles) : Promise.resolve([]),
    { refreshInterval: 30000, initialData: [] },
  );

  const totals = useMemo(() => {
    const used = maps.reduce((sum, map) => sum + map.memoryUsedMb, 0);
    const limit = maps.reduce((sum, map) => sum + map.memoryLimitMb, 0);
    return { used, limit, percent: limit > 0 ? Math.round((used / limit) * 100) : 0 };
  }, [maps]);

  const handleAction = useCallback(async (name: string, action: 'start' | 'stop' | 'restart') => {
    setBusy(true);
    try {
      if (action === 'start') await apiClient.startMap(name);
      if (action === 'stop') await apiClient.stopMap(name);
      if (action === 'restart') await apiClient.restartMap(name);
      await refetch();
      toast(maps.some(m => m.name === name && m.fleet?.managed) ? 'Request queued for the map manager' : `${name} ${action} successful`, 'success');
    } catch (err) {
      toast(`${name}: ${action} failed${err instanceof Error ? ` - ${err.message}` : ''}`, 'error');
    } finally {
      setBusy(false);
    }
  }, [maps, refetch, toast]);

  const handleBulk = useCallback(async (action: 'restart' | 'stop') => {
    const targets = maps.filter((map) => map.status === 'running' && !map.fleet?.managed);
    if (targets.length === 0) {
      toast('No running maps to act on.', 'info');
      return;
    }
    setBusy(true);
    try {
      const results = await Promise.allSettled(targets.map(map =>
        action === 'restart' ? apiClient.restartMap(map.name) : apiClient.stopMap(map.name)));
      const failed = targets.filter((_, i) => results[i].status === 'rejected');
      if (failed.length) toast(`Couldn’t ${action} ${failed.map(map => map.name).join(', ')}.`, 'error');
      else toast(action === 'restart' ? 'Selected maps restarted.' : 'Selected maps stopped.', 'success');
      await refetch();
    } finally {
      setBusy(false);
    }
  }, [maps, refetch, toast]);

  async function handleBackup(name: string) {
    setBusy(true);
    try {
      await apiClient.backupMap(name);
      toast(`Backup created for ${name}.`, 'success');
    } catch {
      toast(`Couldn’t back up ${name}.`, 'error');
    } finally {
      setBusy(false);
    }
  }

  const [fleetFirst, setFleetFirst] = usePreference<boolean>('fleet-first', false);
  const [mapQuery, setMapQuery] = useState('');
  const [mapFilter, setMapFilter] = useState<'all' | 'core' | 'on-demand' | 'running' | 'sleeping'>('all');
  const [showSleeping, setShowSleeping] = useState(false);
  const ops = maps.find(map => map.operations)?.operations;
  const managed = maps.filter(map => map.fleet?.managed);
  const singleManaged = managed.some(map => map.name === single?.name);
  const running = maps.filter(map => map.status === 'running');
  const bulkTargets = running.filter(map => !map.fleet?.managed);
  const bulkScope = managed.length ? 'all running core maps (on-demand maps are excluded)' : 'every running map';
  const sleepingCount = maps.filter(map => map.status !== 'running' && map.fleet?.managed && map.fleet.state === 'sleeping').length;
  const mapTerm = mapQuery.trim().toLowerCase();
  const visibleMaps = maps.filter((map) => {
    const fleetState = map.fleet?.state ?? map.status;
    const matchesQuery = !mapTerm || [map.name, map.fleet?.map, friendlyServiceName(map.name)]
      .filter(Boolean).some(value => String(value).toLowerCase().includes(mapTerm));
    if (!matchesQuery) return false;
    if (mapFilter === 'core') return !map.fleet?.managed;
    if (mapFilter === 'on-demand') return !!map.fleet?.managed;
    if (mapFilter === 'running') return map.status === 'running';
    if (mapFilter === 'sleeping') return map.status !== 'running' && !!map.fleet?.managed;
    const sleeping = map.status !== 'running' && map.fleet?.managed && fleetState === 'sleeping';
    return showSleeping || !sleeping;
  });
  if (error && !maps.length) return <ApiError title="Couldn’t load maps" error={error} onRetry={refetch} />;

  return (
    <div className="space-y-section">
      {managed.length > 0 && <section className="glass-panel space-y-2 p-panel text-sm" aria-label="Map automation">
        <h3 className="text-lg font-semibold">Automatic map management</h3>
        <p>{managed.length} on demand · {managed.filter(m => m.fleet?.state === 'sleeping').length} sleeping · {managed.filter(m => m.fleet?.queue).length} listening</p>
        <p className="text-th-text-s">Maps sleep after 15 empty minutes. Manual sleep requires everyone offline. Bulk actions exclude managed maps.</p>
        {managed.some(m => m.fleet?.stale) && <p role="alert">Manager status delayed. Managed actions paused.</p>}
        {ops && <div className="grid gap-2 sm:grid-cols-2">
          <p>Latest HDD backup · {ops.lastBackup || 'Unknown'}</p>
          <p>Restore test · {ops.lastRestore || 'Pending'}</p>
          <p>Last crash · {ops.lastCrash || 'None recorded'}</p>
          <p>Network · {ops.network || 'Waiting for sample'}</p>
          <p>Alerts · {ops.alert || 'Local only'}</p>
          {ops.warning && <p role="alert" className="text-th-accent">{ops.warning}</p>}
        </div>}
      </section>}
      <ApiError title="Couldn’t refresh maps" error={error} onRetry={refetch} />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Map fleet</h2>
          <p className="mt-1 text-sm text-th-text-s">
            {loading ? 'Checking maps…' : `${running.length} of ${maps.length} running · ${sleepingCount} sleeping on demand`}
          </p>
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <button className="dune-button col-span-2 gap-2 xl:hidden" onClick={() => setFleetFirst(!fleetFirst)}>
            <MapPin aria-hidden="true" className="size-4" />{fleetFirst ? 'Show map first' : 'Show fleet first'}
          </button>
          <button type="button" disabled={!operate || busy || !bulkTargets.length} onClick={() => setPendingBulk('restart')} className="dune-button-muted gap-2">
            <RefreshCcw aria-hidden="true" className="size-4" /> {managed.length ? 'Restart core maps' : 'Restart all'}
          </button>
          <button type="button" disabled={!operate || busy || !bulkTargets.length} onClick={() => setPendingBulk('stop')} className="dune-button-muted gap-2">
            <Square aria-hidden="true" className="size-4" /> {managed.length ? 'Stop core maps' : 'Stop all'}
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-3 rounded-xl border border-th-border-m/70 bg-th-surface-s/40 p-3 sm:flex-row sm:items-center">
        <label className="relative min-w-0 flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 size-4 text-th-text-m" />
          <input type="search" className="dune-input w-full pl-9" aria-label="Search maps" placeholder="Search maps by name or map ID"
            value={mapQuery} onChange={(event) => setMapQuery(event.target.value)} />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter maps">
          {([
            ['all', 'All shown'],
            ['core', 'Core'],
            ['on-demand', 'On demand'],
            ['running', 'Running'],
            ['sleeping', 'Sleeping'],
          ] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mapFilter === value}
              className="dune-button-muted min-h-11 px-3 text-xs aria-pressed:border-th-accent aria-pressed:text-th-accent"
              onClick={() => setMapFilter(value)}>{label}</button>
          ))}
          {sleepingCount > 0 && mapFilter === 'all' && (
            <button type="button" className="min-h-11 px-2 text-xs text-th-accent underline" onClick={() => setShowSleeping(v => !v)}>
              {showSleeping ? 'Hide sleeping maps' : `Show ${sleepingCount} sleeping maps`}
            </button>
          )}
        </div>
        <p className="text-xs text-th-text-m" role="status">{visibleMaps.length} of {maps.length} shown</p>
      </div>
      <div className="grid items-start gap-section xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className={cn('min-w-0', fleetFirst && 'order-2 xl:order-none')}>
          <div id="basin" className="scroll-mt-36">
            <ApiError error={positionsError} title="Player positions unavailable" />
            <HaggaBasinMap players={players} refreshIntervalMs={0} />
          </div>
        </div>
        <div id="fleet" className="min-w-0 scroll-mt-36 space-y-section">
          {loading && !maps.length && <div className="glass-panel h-20 animate-pulse" role="status" aria-label="Checking fleet memory" />}
          {maps.length > 0 && (
            <div className="glass-panel p-panel text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-medium">Fleet memory</span>
                <span className="tabular-nums text-th-text-s">{Math.round(totals.used)} / {Math.round(totals.limit)} MB ({totals.percent}%)</span>
              </div>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-th-border/60">
                <div className={cn('h-full rounded-full', totals.percent >= 85 ? 'bg-th-accent-danger' : 'bg-th-accent')} style={{ width: Math.min(totals.percent, 100) + '%' }} />
              </div>
            </div>
          )}
          {!loading && !maps.length && <p role="status">No maps configured. See Adding maps below.</p>}
          <div className="grid gap-section md:grid-cols-2 xl:grid-cols-1">
            {loading && maps.length === 0 ? (
              <>
                <MapCardSkeleton />
                <MapCardSkeleton />
                <MapCardSkeleton />
                <MapCardSkeleton />
              </>
            ) : visibleMaps.length === 0 ? (
              <p role="status" className="glass-panel p-panel text-sm text-th-text-s">No maps match the current filter.</p>
            ) : (
              visibleMaps.map((map) => (
                <MapCard key={map.name} map={map} busy={!operate || busy} onBackup={handleBackup} onHold={async name => {
                  setBusy(true);
                  try { await apiClient.holdMap(name); toast('One-hour hold requested', 'success'); await refetch(); }
                  catch { toast('Could not request hold', 'error'); }
                  finally { setBusy(false); }
                }}
                  onAction={(name, action) => action === 'start' ? handleAction(name, action) : setSingle({ name, action })} />
              ))
            )}
          </div>

        </div>
      </div>
      <details className="glass-panel px-panel py-2">
        <summary className="text-lg font-semibold">Map activity and base counts</summary>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 text-sm text-th-text-s">
            <Building2 aria-hidden="true" className="size-4" />
            Bases across all maps {bases.error || bases.loading ? '—' : bases.data?.length}
          </span>
        </div>
        <ApiError compact title="Base count unavailable" error={bases.error} onRetry={bases.refetch} />
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleMaps.map((map) => {
            const mapPlayers = players.filter((p) => p.map === map.name);
            const isSelected = selectedMapVehicles === map.name;
            const mapVehicles = isSelected ? (vehicles.data ?? []) : [];

            // Compute most active zones from player positions
            const zones: Record<string, number> = {};
            for (const p of mapPlayers) {
              if (p.x != null && p.y != null) {
                const zoneX = Math.floor((p.x ?? 0) / 50000);
                const zoneY = Math.floor((p.y ?? 0) / 50000);
                const key = `${zoneX},${zoneY}`;
                zones[key] = (zones[key] ?? 0) + 1;
              }
            }
            const topZones = Object.entries(zones).sort((a, b) => b[1] - a[1]).slice(0, 3);

            return (
              <div key={map.name} className={cn('rounded-2xl border p-4', map.status === 'running' ? 'border-emerald-500/15 bg-th-surface-s/50' : 'border-th-border-m/80 bg-th-surface-s/30')}>
                <h3 className="truncate font-semibold text-th-text" title={map.name}>{friendlyServiceName(map.name)}</h3>
                <div className="mt-3 space-y-2">
                  <div className="flex items-center justify-between text-sm">
                    <span className="inline-flex items-center gap-1.5 text-th-text-m"><Users aria-hidden="true" className="h-3.5 w-3.5" /> Players</span>
                    <span className="font-semibold tabular-nums text-th-text">{map.players}</span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span className="inline-flex items-center gap-1.5 text-th-text-m"><Car aria-hidden="true" className="h-3.5 w-3.5" /> Vehicles</span>
                    {isSelected && vehicles.error ? (
                      <button type="button" className="min-h-11 text-th-accent underline" onClick={() => void vehicles.refetch()}>Retry</button>
                    ) : isSelected ? (
                      <span className="font-semibold tabular-nums text-th-text">{vehicles.loading ? 'Loading…' : mapVehicles.length}</span>
                    ) : (
                      <button type="button" aria-label={`Load vehicles for ${map.name}`} onClick={() => setSelectedMapVehicles(map.name)} className="min-h-11 min-w-11 text-sm text-th-accent underline">
                        Load
                      </button>
                    )}
                  </div>
                </div>
                {topZones.length > 0 && (
                  <div className="mt-3 border-t border-th-border-m/60 pt-3">
                    <p className="text-xs uppercase tracking-wider text-th-text-m">Most active zones</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {topZones.map(([zone, count]) => (
                        <span key={zone} className="rounded-full border border-amber-500/20 bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200">
                          {zone} / {count} player{count > 1 ? 's' : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </details>

      <details className="glass-panel px-panel py-2">
        <summary className="text-lg font-semibold">Adding maps</summary>
        <div className="flex items-start gap-3 pb-3">
          <Info aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div>
            <p className="mt-1 text-sm leading-relaxed text-th-text-m">
              Core maps are defined as services in the active compose overlay. On-demand fleets are installed with{' '}
              <code className="rounded bg-th-surface px-1.5 py-0.5 text-xs text-th-accent">./dune init --on-demand</code>{' '}
              and managed by the on-demand map manager (see <code className="rounded bg-th-surface px-1.5 py-0.5 text-xs text-th-accent">docs/ON-DEMAND.md</code>).
              Sleeping on-demand maps wake automatically on travel or from this page. Use the Backups page to create a snapshot before making changes.
            </p>
          </div>
        </div>
      </details>
      <ConfirmDialog
        open={!!single}
        title={`${singleManaged ? 'Sleep' : single?.action === 'stop' ? 'Stop' : 'Restart'} ${single?.name}?`}
        message={singleManaged ? 'The manager checks for players and pending travel before stopping. New travel wakes this map.' : single?.action === 'stop' ? 'Players will disconnect. The map stays offline until you start it again.' : 'Players will disconnect while this map restarts.'}
        confirmLabel={singleManaged ? 'Sleep map' : single?.action === 'stop' ? 'Stop map' : 'Restart map'}
        variant="danger"
        onCancel={() => setSingle(null)}
        onConfirm={() => {
          if (single) void handleAction(single.name, single.action);
          setSingle(null);
        }}
      />
      <ConfirmDialog
        open={pendingBulk !== null}
        title={`${pendingBulk === 'stop' ? 'Stop' : 'Restart'} ${bulkScope}?`}
        message={
          bulkTargets.length
            ? `This will ${pendingBulk} ${bulkTargets.map((map) => friendlyServiceName(map.name)).join(', ')}. Connected players will be disconnected.`
            : 'No running maps to act on.'
        }
        confirmLabel={pendingBulk === 'stop' ? 'Stop maps' : 'Restart maps'}
        variant="danger"
        onCancel={() => setPendingBulk(null)}
        onConfirm={() => {
          const action = pendingBulk;
          setPendingBulk(null);
          if (action) void handleBulk(action);
        }}
      />
    </div>
  );
}
