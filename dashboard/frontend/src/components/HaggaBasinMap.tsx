'use client';

import Link from 'next/link';
import { useAccess } from './RoleAccess';
import { usePreference } from '@/hooks/usePreference';
import { Maximize, Building2, LocateFixed, MapPin, Minus, Navigation, Plus, RotateCcw, Send, Users, X } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import React, { useCallback, useMemo, useState } from 'react';
import { CartesianGrid, Cell, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';

import { useApiSWR } from '@/hooks/useApiSWR';
import { markerGroups } from '@/lib/marker-groups';
import { WindowedItems } from './WindowedItems';
import { BasinTerrain } from './BasinTerrain';
import { useMapZoom } from '@/hooks/useMapZoom';
import { apiClient } from '@/lib/api';
import { DEFAULT_HAGGA_BASIN_BOUNDS, formatSessionDuration, getPlayerMapBounds, getPlayerMapColor, normalizePlayerMapData, type PlayerMapSource } from '@/lib/player-map';
import type { BaseRecord, VehicleRecord } from '@/lib/types';
import { cn } from '@/lib/utils';

const GRID_DIVISIONS = 8;
const HAGGA_BASIN_MAP_NAME = 'hagga-basin';

type ViewMode = 'tactical' | 'chart';

/* Default safe terrain height -- game terrain Z generally ranges 200-3000 */
const SAFE_DEFAULT_Z = 2000;

/* Static preset POI locations -- Z values from real terrain measurements */
const PRESET_LOCATIONS = [
  { name: 'Map Center', x: -50_000, y: -50_000, z: SAFE_DEFAULT_Z },
  { name: 'Northwest Highlands', x: -350_000, y: 250_000, z: SAFE_DEFAULT_Z },
  { name: 'Eastern Dunes', x: 250_000, y: 0, z: SAFE_DEFAULT_Z },
  { name: 'Southern Wastes', x: 50_000, y: -300_000, z: SAFE_DEFAULT_Z },
];

/* Curated Hagga Basin landmarks rendered as visible POI markers on the map.
 * Coordinates are approximate — refine via PR if you measure exact positions
 * in-game. Categories: trader/outpost (cyan), settlement (purple), landmark
 * (sand), wreck/cache (rust). */
type PoiCategory = 'trader' | 'settlement' | 'landmark' | 'wreck';
interface HaggaPoi {
  name: string;
  x: number;
  y: number;
  category: PoiCategory;
}
const HAGGA_BASIN_POIS: HaggaPoi[] = [
  { name: 'Hagga Rift Lookout',        x: -350_000, y:  250_000, category: 'landmark' },
  { name: 'Vermillius Gap',            x:  250_000, y:  150_000, category: 'landmark' },
  { name: 'Anbus IV',                  x: -300_000, y:   50_000, category: 'settlement' },
  { name: 'The Wind Pass',             x: -280_000, y:  180_000, category: 'settlement' },
  { name: 'Imperial Testing Station',  x:  -50_000, y:   80_000, category: 'trader' },
  { name: "Griffin's Reach",           x:  150_000, y:  280_000, category: 'trader' },
  { name: 'Pinnacle Station',          x:   50_000, y: -300_000, category: 'trader' },
  { name: 'Plaza of the Faithful',     x:  -50_000, y: -200_000, category: 'settlement' },
  { name: 'The Old Quarry Testing Station', x:  100_000, y:  -80_000, category: 'landmark' },
  { name: 'Wormsign Watch',            x:  180_000, y: -150_000, category: 'landmark' },
  { name: 'Cave of Birds',             x: -200_000, y: -100_000, category: 'landmark' },
  { name: 'Eastern Trade Post',        x:  280_000, y:        0, category: 'trader' },
  { name: 'Wreck of the Albatross',    x: -120_000, y:  120_000, category: 'wreck' },
];
const POI_CATEGORY_STYLES: Record<PoiCategory, { dot: string; ring: string; label: string }> = {
  trader:     { dot: 'bg-cyan-400',    ring: 'bg-cyan-400/20',    label: 'text-cyan-900 dark:text-cyan-300' },
  settlement: { dot: 'bg-fuchsia-400', ring: 'bg-fuchsia-400/20', label: 'text-fuchsia-900 dark:text-fuchsia-300' },
  landmark:   { dot: 'bg-amber-300',   ring: 'bg-amber-300/20',   label: 'text-amber-900 dark:text-amber-200' },
  wreck:      { dot: 'bg-orange-400',  ring: 'bg-orange-400/20',  label: 'text-orange-900 dark:text-orange-300' },
};

interface TeleportTarget {
  x: number;
  y: number;
  z: number;
  label?: string;
}

/* A unified candidate for the teleport panel: online players (live position
   feed) and offline characters (DB roster). Teleport only takes effect on a
   fresh login from a fully logged-out state, so online candidates are shown
   for visibility but disabled with guidance to log out first. */
interface TeleportCandidate {
  id: string;
  name: string;
  fill: string;
  isOnline: boolean;
}

interface HaggaBasinMapProps {
  players: PlayerMapSource[];
  refreshIntervalMs?: number;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function PlayerPositionTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: ReturnType<typeof normalizePlayerMapData>[number] }> }) {
  if (!active || !payload?.length) {
    return null;
  }

  const player = payload[0].payload;

  return (
    <div className="rounded-2xl border border-amber-500/20 bg-th-bg/95 px-3 py-2 text-xs text-th-text-s shadow-2xl">
      <p className="font-semibold text-amber-900 dark:text-amber-200">{player.name}</p>
      <p className="mt-1 text-th-text-m">{player.mapLabel}</p>
      <p className="mt-1 text-th-text-m">
        X {Math.round(player.x).toLocaleString()} &bull; Y {Math.round(player.y).toLocaleString()}
      </p>
      <p className="mt-1 text-th-text-m">Session {formatSessionDuration(player.sessionSeconds)}</p>
    </div>
  );
}

/* Teleport confirmation dialog */
function TeleportDialog({
  target,
  result,
  candidates,
  onTeleport,
  onBookmark,
  onClose,
  teleporting,
}: {
  target: TeleportTarget;
  result: { success: boolean; message: string } | null;
  candidates: TeleportCandidate[];
  onTeleport: (id: string) => void;
  onBookmark: () => void;
  onClose: () => void;
  teleporting: string | null;
}) {
  const { edit } = useAccess();
  const offlineCount = candidates.filter((c) => !c.isOnline).length;
  return (
    <div className="glass-panel w-full max-w-md [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between border-b border-amber-500/15 px-4 py-3">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-cyan-400" />
          <h3 id="teleport-title" className="text-lg font-semibold text-th-text">Teleport character</h3>
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-full text-th-text-m hover:bg-th-surface-s/50 hover:text-th-text">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="px-4 py-3">
        <button type="button" className="dune-button-muted mb-3" onClick={onBookmark}>Bookmark pin</button>
        {target.label ? (
          <p className="text-sm font-medium text-th-text">{target.label}</p>
        ) : null}
        <p className="mt-1 font-mono text-xs text-th-text-m">
          X: {Math.round(target.x).toLocaleString()} &bull; Y: {Math.round(target.y).toLocaleString()} &bull; Z: {Math.round(target.z).toLocaleString()}
        </p>
        {result && <p role="status" className={cn('mt-3 text-sm', result.success ? 'text-th-accent-success' : 'text-th-accent-danger')}>{result.message}</p>}
        {candidates.length === 0 ? (
          <p className="mt-3 text-xs text-th-text-m">No characters available to teleport.</p>
        ) : (
          <div className="mt-3 flex flex-col gap-1.5">
            <p className="text-xs uppercase tracking-[0.15em] text-th-text-m">
              Select character {offlineCount === 0 ? '(all online — log out first)' : ''}
            </p>
            {candidates.map((candidate) => {
              const disabled = !edit || candidate.isOnline || teleporting !== null;
              return (
                <button
                  key={candidate.id}
                  type="button"
                  disabled={disabled}
                  title={candidate.isOnline ? 'Player is online — log out first; teleport only applies on a fresh login.' : ''}
                  onClick={() => onTeleport(candidate.id)}
                  className={cn(
                    'flex min-h-11 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors',
                    teleporting === candidate.id
                      ? 'border-cyan-500/40 bg-cyan-500/10'
                      : candidate.isOnline
                        ? 'cursor-not-allowed border-th-border-m/40 bg-th-surface-s/20 opacity-60'
                        : 'border-th-border-m/60 bg-th-surface-s/30 hover:border-amber-500/30 hover:bg-amber-500/5',
                  )}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: candidate.fill }} />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-th-text">{candidate.name}</span>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider',
                      candidate.isOnline
                        ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                        : 'bg-th-surface-s/60 text-th-text-m',
                    )}
                  >
                    {candidate.isOnline ? 'Online' : 'Offline'}
                  </span>
                  {teleporting === candidate.id ? (
                    <span className="shrink-0 text-xs text-cyan-900 dark:text-cyan-300">Sending...</span>
                  ) : !candidate.isOnline ? (
                    <Send className="h-3 w-3 shrink-0 text-th-text-m" />
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
        <p className="mt-3 text-xs text-th-text-m">
          Teleport only takes effect on a fresh login from a fully logged-out state. Online characters are disabled.
        </p>
      </div>
    </div>
  );
}

/* Manual coordinate input panel */
function ManualTeleportInput({
  onSubmit,
  onClose,
}: {
  onSubmit: (x: number, y: number, z: number) => void;
  onClose: () => void;
}) {
  const [x, setX] = useState('');
  const [y, setY] = useState('');
  const [z, setZ] = useState('0');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const nx = parseFloat(x);
    const ny = parseFloat(y);
    const nz = parseFloat(z) || 0;
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      onSubmit(nx, ny, nz);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex items-end gap-2">
      <div className="flex-1">
        <label htmlFor="hagga-coord-x" className="text-[10px] uppercase tracking-[0.15em] text-th-text-m">X</label>
        <input id="hagga-coord-x" type="number" value={x} onChange={(e) => setX(e.target.value)} placeholder="-50000"
          className="mt-0.5 w-full rounded-lg border border-th-border-m/60 bg-th-surface-s/30 px-2.5 py-1.5 font-mono text-xs text-th-text placeholder:text-th-text-m focus:border-amber-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60" />
      </div>
      <div className="flex-1">
        <label htmlFor="hagga-coord-y" className="text-[10px] uppercase tracking-[0.15em] text-th-text-m">Y</label>
        <input id="hagga-coord-y" type="number" value={y} onChange={(e) => setY(e.target.value)} placeholder="50000"
          className="mt-0.5 w-full rounded-lg border border-th-border-m/60 bg-th-surface-s/30 px-2.5 py-1.5 font-mono text-xs text-th-text placeholder:text-th-text-m focus:border-amber-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60" />
      </div>
      <div className="flex-1">
        <label htmlFor="hagga-coord-z" className="text-[10px] uppercase tracking-[0.15em] text-th-text-m">Z</label>
        <input id="hagga-coord-z" type="number" value={z} onChange={(e) => setZ(e.target.value)} placeholder="0"
          className="mt-0.5 w-full rounded-lg border border-th-border-m/60 bg-th-surface-s/30 px-2.5 py-1.5 font-mono text-xs text-th-text placeholder:text-th-text-m focus:border-amber-500/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60" />
      </div>
      <button type="submit" disabled={!x || !y}
        className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/20 disabled:opacity-40">
        Set Pin
      </button>
      <button type="button" onClick={onClose} aria-label="Close"
        className="rounded-lg border border-th-border-m/60 px-2 py-1.5 text-xs text-th-text-m hover:bg-th-surface-s/50">
        <X className="h-3.5 w-3.5" />
      </button>
    </form>
  );
}

export function HaggaBasinMap({ players, refreshIntervalMs = 10_000 }: HaggaBasinMapProps) {
  const { edit } = useAccess();
  const [viewMode, setViewMode] = usePreference<ViewMode>('map-mode', 'tactical');
  const [teleportTarget, setTeleportTarget] = useState<TeleportTarget | null>(null);
  const [teleporting, setTeleporting] = useState<string | null>(null);
  const [teleportResult, setTeleportResult] = useState<{ success: boolean; message: string } | null>(null);
  const [showManualInput, setShowManualInput] = useState(false);
  const [showPresets, setShowPresets] = useState(false);
  const [bookmarks, setBookmarks] = usePreference<string[]>('map-bookmarks', []);
  const [landmark, search] = useState('');
  const [group, selectGroup] = useState<string[]>([]);
  const [showBases, setShowBases] = usePreference<boolean>('map-bases', true);
  const [showVehicles, setShowVehicles] = usePreference<boolean>('map-vehicles', true);
  const [showPois, setShowPois] = usePreference<boolean>('map-pois', true);
  const [selectedVehicle, setSelectedVehicle] = useState<VehicleRecord | null>(null);
  const [vehicleTeleportTarget, setVehicleTeleportTarget] = useState<VehicleRecord | null>(null);
  const [vehicleTeleporting, setVehicleTeleporting] = useState<number | null>(null);
  const [pendingVehicleTp, setPendingVehicleTp] = useState<{ vehicle: VehicleRecord; x: number; y: number } | null>(null);
  const coordinates = React.useRef<HTMLDivElement>(null);
  const zoom = useMapZoom();
  const parentOwnsPlayers = refreshIntervalMs <= 0;
  const { data: polledPlayers } = useApiSWR(
    parentOwnsPlayers ? null : 'api/players/positions',
    () => apiClient.getPlayerPositions(),
    { refreshInterval: refreshIntervalMs || undefined },
  );
  const { data: bases } = useApiSWR('api/bases', () => apiClient.getBases(), {
    refreshInterval: parentOwnsPlayers ? 0 : 60_000,
  });
  const { data: vehicles, refetch: refetchVehicles } = useApiSWR(
    `api/vehicles/${HAGGA_BASIN_MAP_NAME}`,
    () => apiClient.getVehicles(HAGGA_BASIN_MAP_NAME),
    { refreshInterval: parentOwnsPlayers ? 0 : refreshIntervalMs },
  );
  /* Fetch the full character roster (online + offline) so we can teleport
     offline characters too. The teleport API only takes effect on a fresh
     login from a fully logged-out state, so offline players are the
     primary intended audience for this feature. */
  const { data: allCharacters } = useApiSWR('api/characters', () => apiClient.getCharacters(), {
    refreshInterval: parentOwnsPlayers ? 0 : 30_000,
  });

  const sourcePlayers = polledPlayers ?? players;
  const normalizedPlayers = useMemo(() => normalizePlayerMapData(sourcePlayers), [sourcePlayers]);
  const bounds = useMemo(() => getPlayerMapBounds(normalizedPlayers), [normalizedPlayers]);

  /* Build the list of teleport candidates: online players keep their live
     telemetry color; offline characters from the DB roster fill in the rest.
     Online candidates are surfaced for visibility but disabled in the dialog
     because the server overwrites actor transforms live — teleport only
     applies on a fresh login from a fully logged-out state. */
  const teleportCandidates = useMemo<TeleportCandidate[]>(() => {
    // Missing coordinates do not imply logout. Character IDs and Steam IDs
    // may differ, so compare the account metadata before offering an action.
    const onlineIds = new Set(sourcePlayers.map(p => p.steamId));
    const onlineList = sourcePlayers.map(player => ({
      id: player.steamId, name: player.name, fill: getPlayerMapColor(player.map), isOnline: true,
    }));
    const offlineList = (allCharacters ?? []).filter(c =>
      String(c.metadata?.online_status).toLowerCase() !== 'online' &&
      ![c.id, c.metadata?.steamId, c.metadata?.steam_id].some(id => typeof id === 'string' && onlineIds.has(id))
    ).map(c => ({ id: c.id, name: c.name, fill: '#94a3b8', isOnline: false }));
    return [...onlineList, ...offlineList];
  }, [sourcePlayers, allCharacters]);

  /* Use full Hagga Basin bounds for click-to-coordinate mapping */
  const mapBounds = DEFAULT_HAGGA_BASIN_BOUNDS;

  /* In tactical view, position everything using full map bounds so dots and pins
     align with the HD background image. Chart view uses player-relative bounds. */
  const plottedPlayers = useMemo(() => {
    const b = mapBounds;
    const spanX = Math.max(b.maxX - b.minX, 1);
    const spanY = Math.max(b.maxY - b.minY, 1);

    return normalizedPlayers.map((player) => ({
      ...player,
      left: clamp(((player.x - b.minX) / spanX) * 100, 1, 99),
      top: clamp(100 - ((player.y - b.minY) / spanY) * 100, 1, 99),
    }));
  }, [mapBounds, normalizedPlayers]);

  // Measure the square map before its zoom transform. A percentage grid
  // can split two nearly coincident markers across a cell boundary.
  const [mapWidth, setMapWidth] = useState(0);
  const measureMap = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    setMapWidth(node.clientWidth);
    const observer = new ResizeObserver(([entry]) => setMapWidth(entry.contentRect.width));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const pixels = mapWidth * zoom.scale;
  const clusters = useMemo(() => markerGroups(plottedPlayers, pixels), [plottedPlayers, pixels]);

  const plottedBases = useMemo(() => {
    if (!bases) return [];
    const b = mapBounds;
    const spanX = Math.max(b.maxX - b.minX, 1);
    const spanY = Math.max(b.maxY - b.minY, 1);
    return bases.map((base) => ({
      ...base,
      left: clamp(((base.x - b.minX) / spanX) * 100, 1, 99),
      top: clamp(100 - ((base.y - b.minY) / spanY) * 100, 1, 99),
    }));
  }, [bases, mapBounds]);

  /* Convert vehicle positions to map percentages */
  const plottedVehicles = useMemo(() => {
    if (!vehicles) return [];
    const b = mapBounds;
    const spanX = Math.max(b.maxX - b.minX, 1);
    const spanY = Math.max(b.maxY - b.minY, 1);
    return vehicles.map((vehicle) => ({
      ...vehicle,
      left: clamp(((vehicle.x - b.minX) / spanX) * 100, 1, 99),
      top: clamp(100 - ((vehicle.y - b.minY) / spanY) * 100, 1, 99),
    }));
  }, [vehicles, mapBounds]);

  const baseGroups = useMemo(() => markerGroups(plottedBases, pixels, 36), [plottedBases, pixels]);
  const vehicleGroups = useMemo(() => markerGroups(plottedVehicles, pixels, 36), [plottedVehicles, pixels]);
  const [choices, setChoices] = useState<(BaseRecord | VehicleRecord)[]>([]);
  const chooseMarker = (record: BaseRecord | VehicleRecord) => {
    setChoices([]);
    setTeleportResult(null);
    if ('actor_id' in record) setSelectedVehicle(record);
    else setTeleportTarget({ x: record.x, y: record.y, z: record.z, label: `Base #${record.id} (${record.piece_count} pieces)` });
  };

  /* Convert POI positions to map percentages */
  const plottedPois = useMemo(() => {
    const b = mapBounds;
    const spanX = Math.max(b.maxX - b.minX, 1);
    const spanY = Math.max(b.maxY - b.minY, 1);
    return HAGGA_BASIN_POIS.map((poi) => ({
      ...poi,
      left: clamp(((poi.x - b.minX) / spanX) * 100, 1, 99),
      top: clamp(100 - ((poi.y - b.minY) / spanY) * 100, 1, 99),
    }));
  }, [mapBounds]);

  const visiblePois = useMemo(() => showPois
    ? plottedPois.filter(p => p.name.toLowerCase().includes(landmark.toLowerCase()))
    : [], [showPois, plottedPois, landmark]);

  // Keep landmarks geographically fixed. Move only the clickable badge,
  // connecting it back to its anchor when a nearby target would cover it.
  const badges = useMemo(() => {
    const size = mapWidth * zoom.scale;
    if (!size) return [];
    const occupied = visiblePois.map(p => ({ x: p.left * size / 100, y: p.top * size / 100 }));
    return clusters.map(players => {
      const x = players[0].left * size / 100;
      const y = players[0].top * size / 100;
      const fits = (cx: number, cy: number) => cx >= 22 && cy >= 22 && cx <= size - 22 && cy <= size - 22 &&
        occupied.every(p => Math.max(Math.abs(p.x - cx), Math.abs(p.y - cy)) >= 46);
      let dx = 0, dy = 0;
      if (!fits(x, y)) {
        // Search outward from the nearest in-bounds point, including corners.
        const originX = clamp(x, 22, size - 22);
        const originY = clamp(y, 22, size - 22);
        search: for (let r = 0; r <= 120; r += 12) {
          for (let offset = -r; offset <= r; offset += 12) {
            for (const [u, v] of [[r, offset], [-r, offset], [offset, r], [offset, -r]]) {
              if (fits(originX + u, originY + v)) {
                dx = originX + u - x;
                dy = originY + v - y;
                break search;
              }
            }
          }
        }
      }
      occupied.push({ x: x + dx, y: y + dy });
      return { players, dx, dy };
    });
  }, [clusters, mapWidth, visiblePois, zoom.scale]);

  /* Convert a teleport target to percent position on the map (same bounds as dots) */
  const targetPosition = useMemo(() => {
    if (!teleportTarget) return null;
    const b = mapBounds;
    const spanX = Math.max(b.maxX - b.minX, 1);
    const spanY = Math.max(b.maxY - b.minY, 1);
    return {
      left: clamp(((teleportTarget.x - b.minX) / spanX) * 100, 0, 100),
      top: clamp(100 - ((teleportTarget.y - b.minY) / spanY) * 100, 0, 100),
    };
  }, [teleportTarget, mapBounds]);

  /* Click on tactical map to place a teleport pin or vehicle target */
  const handleMapClick = useCallback(
    async (e: React.MouseEvent<HTMLDivElement>) => {
      if (zoom.scale > 1) return; // Disable click-to-pin while zoomed (prevents misclicks during pan)
      const rect = e.currentTarget.getBoundingClientRect();
      const pctX = (e.clientX - rect.left) / rect.width;
      const pctY = (e.clientY - rect.top) / rect.height;
      const spanX = mapBounds.maxX - mapBounds.minX;
      const spanY = mapBounds.maxY - mapBounds.minY;
      const gameX = mapBounds.minX + pctX * spanX;
      const gameY = mapBounds.maxY - pctY * spanY; // Y is inverted (top=maxY)

      if (vehicleTeleportTarget) {
        setPendingVehicleTp({ vehicle: vehicleTeleportTarget, x: gameX, y: gameY });
        return;
      }

      setTeleportTarget({ x: gameX, y: gameY, z: SAFE_DEFAULT_Z });
      setTeleportResult(null);
    },
    [mapBounds, vehicleTeleportTarget, zoom.scale],
  );

  /* Track cursor to show live game coordinates under the pointer */
  const handleMapMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const label = coordinates.current;
      if (!label || zoom.scale > 1) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pctX = (e.clientX - rect.left) / rect.width;
      const pctY = (e.clientY - rect.top) / rect.height;
      const spanX = mapBounds.maxX - mapBounds.minX;
      const spanY = mapBounds.maxY - mapBounds.minY;
      const x = Math.round(mapBounds.minX + pctX * spanX);
      const y = Math.round(mapBounds.maxY - pctY * spanY);
      label.textContent = `X ${x.toLocaleString()} • Y ${y.toLocaleString()}`;
      label.hidden = false;
    },
    [mapBounds, zoom.scale],
  );

  /* Execute teleport via API */
  const handleTeleport = useCallback(
    async (steamId: string) => {
      if (!teleportTarget) return;
      setTeleporting(steamId);
      setTeleportResult(null);
      try {
        // The API expects account_id (character_id), not steamId. Find the matching player.
        // For now, use steamId as character_id since that's how the API works
        const result = await apiClient.teleportCharacter(steamId, teleportTarget.x, teleportTarget.y, teleportTarget.z);
        const pos = result.position ?? { x: teleportTarget.x, y: teleportTarget.y, z: teleportTarget.z };
        setTeleportResult({ success: true, message: `Teleported to (${Math.round(pos.x)}, ${Math.round(pos.y)}, Z:${Math.round(pos.z)}). Log out first, then log back in.` });
      } catch (err) {
        setTeleportResult({ success: false, message: err instanceof Error ? err.message : 'Teleport failed' });
      } finally {
        setTeleporting(null);
      }
    },
    [teleportTarget],
  );

  const closeTeleport = () => {
    setTeleportTarget(null);
    setTeleportResult(null);
  };

  const emptyMessage = sourcePlayers.length === 0 ? 'No live positions' : 'Players are online, but coordinate telemetry is unavailable.';

  return (
    <section className="glass-panel overflow-hidden fullscreen:overflow-y-auto fullscreen:bg-th-bg">
      {choices.length > 0 && <Modal labelledBy="nearby-title" onCancel={() => setChoices([])}>
        <div className="w-[min(25rem,calc(100vw-2rem))] space-y-3 p-panel">
          <h2 id="nearby-title" className="font-semibold">Choose a map marker</h2>
          <WindowedItems label="Nearby markers" className="grid gap-1" items={choices}
            render={record => {
              const label = 'actor_id' in record ? record.vehicle_type + ' #' + record.actor_id : 'Base #' + record.id;
              return <button type="button" key={label} onClick={() => chooseMarker(record)}
                className="min-h-11 w-full text-left text-th-accent wrap-anywhere">{label}
                <span className="block text-xs text-th-text-s">{Math.round(record.x)}, {Math.round(record.y)}</span>
              </button>;
            }} />
          <button type="button" className="dune-button-muted" onClick={() => setChoices([])}>Close</button>
        </div>
      </Modal>}
      {group.length > 0 && <Modal labelledBy="marker-title" onCancel={() => selectGroup([])}>
        <div className="space-y-3 p-panel"><h2 id="marker-title">Players at this location</h2>
          {group.map((name, i) => <Link className="block text-th-accent underline" key={i} href={'/players?q=' + encodeURIComponent(name)}>{name}</Link>)}
          <button className="dune-button-muted" onClick={() => selectGroup([])}>Close</button>
        </div>
      </Modal>}
      <div className="flex flex-wrap gap-2 px-panel pt-panel">
        <input className="dune-input min-w-0 flex-1 basis-40" type="search" aria-label="Find landmark" placeholder="Find landmark" value={landmark} onChange={e => { search(e.target.value); setShowPois(true); }} />
        <button className="dune-button-muted gap-2" onClick={e => {
          const section = e.currentTarget.closest('section')!;
          if (document.fullscreenElement) void document.exitFullscreen();
          else if (section.requestFullscreen) void section.requestFullscreen().catch(() => section.classList.toggle('map-expanded'));
          else section.classList.toggle('map-expanded');
        }}><Maximize className="size-4" />Toggle full screen</button>
      </div>
      {bookmarks.length > 0 && <div className="flex flex-wrap gap-2 px-panel pt-3">
        {bookmarks.map(raw => {
          let pin: TeleportTarget;
          try {
            pin = JSON.parse(raw);
            if (!pin || ![pin.x, pin.y, pin.z].every(Number.isFinite)) return null;
          } catch {
            return null;
          }
          const label = typeof pin.label === 'string' ? pin.label : Math.round(pin.x) + ', ' + Math.round(pin.y);
          return <div key={raw} className="flex max-w-full gap-1">
            <button type="button" className="dune-button-muted min-w-0 wrap-anywhere"
              onClick={() => setTeleportTarget(pin)}>Open bookmark {label}</button>
            <button type="button" className="dune-button-muted" aria-label={'Remove bookmark ' + label}
              onClick={() => setBookmarks(bookmarks.filter(value => value !== raw))}><X className="size-4" aria-hidden /></button>
          </div>;
        })}
      </div>}
      {landmark && <p role="status" className="px-panel pt-2 text-sm">{plottedPois.filter(p => p.name.toLowerCase().includes(landmark.toLowerCase())).length} matching landmarks</p>}
      <div className="border-b border-th-border-m/80 p-panel">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <h2 className="text-xl font-semibold text-th-text">Hagga Basin</h2>
            <p className="mt-2 max-w-3xl text-sm text-th-text-m">
              Select a landmark or place a pin. Only offline characters can be moved.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-sm text-th-text-m">
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-500/20 bg-amber-500/10 px-3 py-1.5 text-amber-900 dark:text-amber-200">
              <Users className="h-4 w-4" /> {plottedPlayers.length ? plottedPlayers.length + ' tracked' : emptyMessage}
            </span>
            {refreshIntervalMs > 0 ? <span>Refreshes every {Math.round(refreshIntervalMs / 1000)}s</span> : null}
            <div className="inline-flex rounded-full border border-th-border/80 bg-th-bg/80 p-1">
              {(['tactical', 'chart'] as ViewMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={viewMode === mode}
                  onClick={() => setViewMode(mode)}
                  className={cn(
                    'inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium capitalize transition-colors',
                    viewMode === mode ? 'bg-th-accent/10 text-th-accent' : 'text-th-text-m hover:text-th-text-s',
                  )}
                >
                  {mode === 'tactical' ? 'Tactical' : 'Chart'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Teleport toolbar */}
      <details className="border-b border-th-border-m/60 px-panel">
        <summary className="text-sm font-medium text-th-accent">
          <Navigation aria-hidden className="mx-1 inline size-4" />Map layers and teleport controls
        </summary>
        <div className="relative flex flex-wrap items-center gap-2 pb-3">

          {/* Preset locations dropdown */}
          <div className="sm:relative">
            <button
              type="button"
              aria-expanded={showPresets}
              onClick={() => setShowPresets(!showPresets)}
              className={cn(
                'min-h-11 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
                showPresets
                  ? 'border-th-accent/50 bg-th-accent/10 text-th-accent'
                  : 'border-th-border-m/60 text-th-text-m hover:border-amber-500/30 hover:text-th-text',
              )}
            >
              <MapPin className="mr-1.5 inline-block h-3 w-3" />
              Presets
            </button>
            {showPresets ? (
              <div className="absolute left-0 top-full z-50 mt-1 max-h-72 w-full overflow-y-auto sm:w-64 rounded-xl border border-amber-500/20 bg-th-bg/95 py-1 shadow-2xl backdrop-blur-xl">
                {/* Player bases from DB */}
                {bases && bases.length > 0 ? (
                  <>
                    <p className="px-3 py-1.5 text-[10px] uppercase tracking-[0.15em] text-th-accent-success">Player Bases</p>
                    {bases.map((base) => (
                      <button
                        key={`base-${base.id}`}
                        type="button"
                        onClick={() => {
                          setTeleportTarget({ x: base.x, y: base.y, z: base.z, label: `Base #${base.id} (${base.piece_count} pcs)` });
                          setShowPresets(false);
                          setTeleportResult(null);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-emerald-500/10"
                      >
                        <Building2 className="h-3 w-3 shrink-0 text-emerald-400/60" />
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-th-text">Base #{base.id} <span className="text-th-text-m">({base.piece_count} pieces)</span></p>
                          <p className="font-mono text-[10px] text-th-text-m">{Math.round(base.x).toLocaleString()}, {Math.round(base.y).toLocaleString()}, Z:{Math.round(base.z).toLocaleString()}</p>
                        </div>
                      </button>
                    ))}
                    <div className="mx-3 my-1 border-t border-th-border-m/40" />
                  </>
                ) : null}
                {/* Static POI presets */}
                <p className="px-3 py-1.5 text-[10px] uppercase tracking-[0.15em] text-th-accent">Landmarks</p>
                {PRESET_LOCATIONS.map((loc) => (
                  <button
                    key={loc.name}
                    type="button"
                    onClick={() => {
                      setTeleportTarget({ x: loc.x, y: loc.y, z: loc.z, label: loc.name });
                      setShowPresets(false);
                      setTeleportResult(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-amber-500/10"
                  >
                    <MapPin className="h-3 w-3 shrink-0 text-amber-500/60" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-th-text">{loc.name}</p>
                      <p className="font-mono text-[10px] text-th-text-m">{loc.x.toLocaleString()}, {loc.y.toLocaleString()}</p>
                    </div>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Manual coordinate input toggle */}
          <button
            type="button"
            aria-expanded={showManualInput}
            onClick={() => setShowManualInput(!showManualInput)}
            className={cn(
              'min-h-11 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
              showManualInput
                ? 'border-th-accent/50 bg-th-accent/10 text-th-accent'
                : 'border-th-border-m/60 text-th-text-m hover:border-amber-500/30 hover:text-th-text',
            )}
          >
            Coordinates
          </button>

          {/* Show/hide bases toggle */}
          <button
            type="button"
            aria-pressed={showBases}
            onClick={() => setShowBases(!showBases)}
            className={cn(
              'min-h-11 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
              showBases
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-300'
                : 'border-th-border-m/60 text-th-text-m hover:border-emerald-500/30 hover:text-th-text',
            )}
          >
            <Building2 className="mr-1.5 inline-block h-3 w-3" />
            Bases {bases ? `(${bases.length})` : ''}
          </button>

          {/* Show/hide vehicles toggle */}
          <button
            type="button"
            aria-pressed={showVehicles}
            onClick={() => setShowVehicles(!showVehicles)}
            className={cn(
              'min-h-11 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
              showVehicles
                ? 'border-sky-500/40 bg-sky-500/10 text-sky-900 dark:text-sky-300'
                : 'border-th-border-m/60 text-th-text-m hover:border-sky-500/30 hover:text-th-text',
            )}
          >
            <Navigation className="mr-1.5 inline-block h-3 w-3" />
            Vehicles {vehicles ? `(${vehicles.length})` : ''}
          </button>

          {/* Show/hide POIs toggle */}
          <button
            type="button"
            aria-pressed={showPois}
            onClick={() => setShowPois(!showPois)}
            className={cn(
              'min-h-11 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors',
              showPois
                ? 'border-th-accent/50 bg-th-accent/10 text-th-accent'
                : 'border-th-border-m/60 text-th-text-m hover:border-amber-500/30 hover:text-th-text',
            )}
          >
            <MapPin className="mr-1.5 inline-block h-3 w-3" />
            POIs ({HAGGA_BASIN_POIS.length})
          </button>

          {/* Clear pin */}
          {teleportTarget ? (
            <button
              type="button"
              onClick={() => { setTeleportTarget(null); setTeleportResult(null); }}
              className="rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-400 transition-colors hover:bg-red-500/10"
            >
              Clear Pin
            </button>
          ) : null}

          {/* Teleport result toast */}
          {teleportResult ? (
            <span className={cn(
              'ml-auto rounded-full px-3 py-1 text-xs font-medium',
              teleportResult.success
                ? 'border border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
                : 'border border-red-500/20 bg-red-500/10 text-red-400',
            )}>
              {teleportResult.message}
            </span>
          ) : (
            <span className="ml-auto text-xs text-th-text-m">
              {vehicleTeleportTarget ? `Click map to move vehicle #${vehicleTeleportTarget.actor_id}` : 'Click map to place pin, or use presets'}
            </span>
          )}
        </div>

        {/* Manual input row */}
        {showManualInput ? (
          <div className="mt-2">
            <ManualTeleportInput
              onSubmit={(x, y, z) => {
                setTeleportTarget({ x, y, z, label: `Custom (${Math.round(x)}, ${Math.round(y)})` });
                setShowManualInput(false);
                setTeleportResult(null);
              }}
              onClose={() => setShowManualInput(false)}
            />
          </div>
        ) : null}
      </details>

      <div className="p-0 min-[360px]:p-2 sm:p-panel">
        {viewMode === 'tactical' ? (
          <div
            className={cn(
              'relative overflow-hidden rounded-3xl border sand-glow',
              teleportTarget || vehicleTeleportTarget ? 'border-cyan-500/30' : 'border-amber-500/15',
              zoom.scale <= 1 ? 'cursor-crosshair' : 'cursor-grab',
            )}
            {...zoom.containerProps}
            style={{
              aspectRatio: '1 / 1',
              width: '100%',
              ...zoom.containerProps.style,
              cursor: zoom.scale <= 1 ? 'crosshair' : 'grab',
            }}
            onClick={handleMapClick}
            onMouseMove={handleMapMove}
            onMouseLeave={() => { if (coordinates.current) coordinates.current.hidden = true; }}
          >
            {zoom.scale <= 1 && <div ref={coordinates} hidden aria-hidden
              className="pointer-events-none absolute right-3 top-3 z-20 rounded-lg border border-amber-500/30 bg-th-bg/90 px-2.5 py-1.5 font-mono text-xs text-amber-700 dark:text-amber-200" />}
            <div ref={measureMap} style={zoom.transformStyle} className="absolute inset-0">
              <BasinTerrain scale={zoom.scale} />
              <div className="absolute inset-0 bg-stone-900/30 dark:bg-black/40" />
              <div
                aria-hidden="true"
                className="absolute inset-0 opacity-25"
                style={{
                  backgroundImage: 'linear-gradient(rgba(251, 191, 36, 0.15) 1px, transparent 1px), linear-gradient(90deg, rgba(251, 191, 36, 0.15) 1px, transparent 1px)',
                  backgroundSize: `${100 / GRID_DIVISIONS}% ${100 / GRID_DIVISIONS}%`,
                }}
              />



              {/* Player dots */}
              {badges.map(({ players: [player, ...others], dx, dy }, index) => (
                <button
                  key={`${player.steamId}-${index}`}
                  type="button"
                  className="group absolute grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center"
                  style={{ left: `calc(${player.left}% + ${dx / zoom.scale}px)`,
                    top: `calc(${player.top}% + ${dy / zoom.scale}px)`, scale: 1 / zoom.scale }}
                  aria-label={others.length ? (others.length + 1) + ' players' : player.name + ' on ' + player.mapLabel}
                  onClick={e => { e.stopPropagation(); selectGroup([player, ...others].map(p => p.name)); }}
                >
                  {(dx !== 0 || dy !== 0) && <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-px origin-left bg-amber-300"
                    style={{ width: Math.hypot(dx, dy), transform: `rotate(${Math.atan2(-dy, -dx)}rad)` }} />}
                  {others.length > 0 && <span className="absolute left-1/2 top-1/2 z-10 grid size-8 -translate-1/2 place-items-center rounded-full bg-amber-300 font-bold text-black">{others.length + 1}</span>}
                  <span className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full bg-amber-300/20 blur-md" />
                  <span className="relative block h-3.5 w-3.5 rounded-full border-2 border-amber-100 bg-amber-400 shadow-[0_0_18px_rgba(251,191,36,0.75)] transition-transform duration-150 ease-[var(--ease-out-expo)] group-hover:scale-125" />
                  <span className="pointer-events-none absolute bottom-[calc(100%+0.75rem)] left-1/2 hidden min-w-max -translate-x-1/2 rounded-xl border border-amber-500/20 bg-th-bg/95 px-3 py-2 text-left text-xs text-th-text-s shadow-2xl group-hover:block">
                    <span className="block font-semibold text-amber-900 dark:text-amber-200">{player.name}</span>
                    <span className="mt-1 block text-th-text-m">{player.mapLabel}</span>
                    <span className="mt-1 block font-mono text-[10px] text-th-text-m">
                      X: {Math.round(player.x).toLocaleString()} &bull; Y: {Math.round(player.y).toLocaleString()}{player.z !== null ? ` • Z: ${Math.round(player.z).toLocaleString()}` : ''}
                    </span>
                  </span>
                </button>
              ))}

              {/* Base markers */}
              {showBases && baseGroups.map(([base, ...others]) => (
                <button
                  key={`base-${base.id}`}
                  type="button"
                  className="group absolute -translate-x-1/2 -translate-y-1/2"
                  style={{ left: `${base.left}%`, top: `${base.top}%`, scale: 1 / zoom.scale }}
                  aria-label={others.length ? (others.length + 1) + ' bases' : `Base #${base.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (others.length) setChoices([base, ...others]);
                    else chooseMarker(base);
                  }}
                >
                  <span className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-emerald-400/20 blur-sm" />
                  {others.length > 0 && <span className="absolute -right-3 -top-3 z-10 rounded bg-th-bg px-1 text-xs text-th-text">{others.length + 1}</span>}
                  <Building2 className="relative h-4 w-4 text-emerald-400 drop-shadow-[0_0_8px_rgba(52,211,153,0.6)] transition-transform group-hover:scale-125" />
                  <span className="pointer-events-none absolute bottom-[calc(100%+0.75rem)] left-1/2 hidden min-w-max -translate-x-1/2 rounded-xl border border-emerald-500/20 bg-th-bg/95 px-3 py-2 text-left text-xs text-th-text-s shadow-2xl group-hover:block">
                    <span className="block font-semibold text-emerald-400">Base #{base.id}</span>
                    {base.owner_name ? <span className="mt-1 block text-th-text-m">{base.owner_name}</span> : null}
                    <span className="mt-1 block text-th-text-m">{base.piece_count} building pieces</span>
                    <span className="mt-1 block font-mono text-[10px] text-th-text-m">
                      X: {Math.round(base.x).toLocaleString()} &bull; Y: {Math.round(base.y).toLocaleString()} &bull; Z: {Math.round(base.z).toLocaleString()}
                    </span>
                    <span className="mt-1 block text-xs text-cyan-900 dark:text-cyan-300">Click to set teleport pin</span>
                  </span>
                </button>
              ))}

              {/* Vehicle markers */}
              {showVehicles && vehicleGroups.map(markers => {
                const vehicle = markers.find(v => v.actor_id === selectedVehicle?.actor_id) ?? markers[0];
                const isSelected = selectedVehicle?.actor_id === vehicle.actor_id;
                const isTargeting = vehicleTeleportTarget?.actor_id === vehicle.actor_id;
                return (
                  <div
                    key={`vehicle-${vehicle.actor_id}`}
                    className="group absolute -translate-x-1/2 -translate-y-1/2"
                    style={{ left: `${vehicle.left}%`, top: `${vehicle.top}%`, scale: 1 / zoom.scale }}
                  >
                    <button
                      type="button"
                      className="relative block"
                      aria-label={markers.length > 1 ? markers.length + ' vehicles' : `${vehicle.vehicle_type} #${vehicle.actor_id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (markers.length > 1 && !isSelected) setChoices(markers);
                        else setSelectedVehicle(isSelected ? null : vehicle);
                        setTeleportResult(null);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (markers.length > 1) setChoices(markers);
                        else setSelectedVehicle(vehicle);
                        setTeleportResult(null);
                      }}
                    >
                      <span className="absolute left-1/2 top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-sky-400/20 blur-sm" />
                      {markers.length > 1 && <span className="absolute -right-3 -top-3 z-10 rounded bg-th-bg px-1 text-xs text-th-text">{markers.length}</span>}
                      <Navigation className={cn(
                        'relative h-4 w-4 rotate-45 drop-shadow-[0_0_8px_rgba(56,189,248,0.65)] transition-transform group-hover:scale-125',
                        isTargeting ? 'text-cyan-300' : 'text-sky-400',
                      )} />
                    </button>
                    <span className="pointer-events-none absolute bottom-[calc(100%+0.75rem)] left-1/2 hidden min-w-max -translate-x-1/2 rounded-xl border border-sky-500/20 bg-th-bg/95 px-3 py-2 text-left text-xs text-th-text-s shadow-2xl group-hover:block">
                      <span className="block font-semibold capitalize text-sky-300">{vehicle.vehicle_type} #{vehicle.actor_id}</span>
                      <span className="mt-1 block max-w-80 truncate text-th-text-m">{vehicle.class_name}</span>
                      {vehicle.owner_player_id_if_any ? <span className="mt-1 block text-th-text-m">Owner {vehicle.owner_player_id_if_any}</span> : null}
                      <span className="mt-1 block font-mono text-[10px] text-th-text-m">
                        X: {Math.round(vehicle.x).toLocaleString()} &bull; Y: {Math.round(vehicle.y).toLocaleString()} &bull; Z: {Math.round(vehicle.z).toLocaleString()}
                      </span>
                      <span className="mt-1 block text-xs text-cyan-900 dark:text-cyan-300">Click for admin actions</span>
                    </span>
                    {isSelected ? (
                      <div className="absolute left-1/2 top-[calc(100%+0.75rem)] z-40 w-56 -translate-x-1/2 rounded-xl border border-sky-500/30 bg-th-bg/95 p-3 text-xs shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
                        <p className="font-semibold capitalize text-sky-300">{vehicle.vehicle_type} #{vehicle.actor_id}</p>
                        <p className="mt-1 truncate text-[10px] text-th-text-m">{vehicle.class_name}</p>
                        <button
                          type="button"
                          disabled={!edit || vehicleTeleporting !== null}
                          onClick={() => {
                            setVehicleTeleportTarget(vehicle);
                            setTeleportTarget(null);
                            setTeleportResult(null);
                          }}
                          className="mt-3 w-full rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-left text-xs font-semibold text-cyan-300 transition-colors hover:bg-cyan-500/20 disabled:opacity-50"
                        >
                          {isTargeting ? 'Click target on map' : 'Teleport here...'}
                        </button>
                        {isTargeting ? (
                          <button
                            type="button"
                            onClick={() => setVehicleTeleportTarget(null)}
                            className="mt-1 w-full rounded-lg border border-th-border-m/60 px-3 py-1.5 text-left text-xs text-th-text-m transition-colors hover:bg-th-surface-s/50"
                          >
                            Cancel target selection
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {/* POI markers */}
              {visiblePois.map((poi) => {
                const styles = POI_CATEGORY_STYLES[poi.category];
                return (
                  <button
                    key={`poi-${poi.name}`}
                    type="button"
                    className="group absolute flex size-11 max-[360px]:size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
                    style={{ left: `${poi.left}%`, top: `${poi.top}%`, scale: 1 / zoom.scale }}
                    aria-label={poi.name}
                    onClick={(e) => {
                      e.stopPropagation();
                      setTeleportTarget({ x: poi.x, y: poi.y, z: SAFE_DEFAULT_Z, label: poi.name });
                      setTeleportResult(null);
                    }}
                  >
                    <span className={cn('absolute left-1/2 top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-full blur-sm', styles.ring)} />
                    <span className={cn('relative block h-3.5 w-3.5 rounded-full border border-white/70 shadow-[0_0_6px_rgba(255,255,255,0.4)] transition-transform group-hover:scale-125', styles.dot)} />
                    <span className={cn('pointer-events-none absolute left-1/2 top-[calc(100%+2px)] hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-white/10 bg-th-bg/85 px-1.5 py-0.5 text-[9px] font-medium drop-shadow-md sm:block', styles.label)}>
                      {poi.name}
                    </span>
                    <span className="pointer-events-none absolute bottom-[calc(100%+0.5rem)] left-1/2 hidden min-w-max -translate-x-1/2 rounded-xl border border-white/10 bg-th-bg/95 px-3 py-2 text-left text-xs shadow-2xl group-hover:block">
                      <span className={cn('block font-semibold', styles.label)}>{poi.name}</span>
                      <span className="mt-1 block text-th-text-m capitalize">{poi.category} · approx</span>
                      <span className="mt-1 block font-mono text-[10px] text-th-text-m">
                        X: {poi.x.toLocaleString()} &bull; Y: {poi.y.toLocaleString()}
                      </span>
                      <span className="mt-1 block text-xs text-cyan-900 dark:text-cyan-300">Click to set teleport pin</span>
                    </span>
                  </button>
                );
              })}

              {/* Teleport target pin */}
              {targetPosition ? (
                <div
                  className="absolute -translate-x-1/2 -translate-y-full"
                  style={{ left: `${targetPosition.left}%`, top: `${targetPosition.top}%` }}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="relative">
                    <MapPin className="h-8 w-8 text-cyan-400 drop-shadow-[0_0_12px_rgba(34,211,238,0.6)]" fill="rgba(34,211,238,0.3)" />
                    <span className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded-lg border border-cyan-500/30 bg-th-bg/90 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
                      {teleportTarget?.label ?? `${Math.round(teleportTarget?.x ?? 0)}, ${Math.round(teleportTarget?.y ?? 0)}`}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Fixed overlay labels */}
            <div className="pointer-events-none absolute left-4 top-4 hidden sm:block rounded-full border border-amber-400/20 bg-th-bg/95 px-3 py-1 text-xs font-medium uppercase tracking-[0.24em] text-amber-900 dark:text-amber-200">
              Hagga Basin
            </div>
            <div className="pointer-events-none absolute right-4 top-4 hidden sm:flex flex-col items-end gap-1 text-[10px] text-th-text-m">
              <span className="rounded-full border border-th-border/80 bg-th-bg/95 px-2.5 py-0.5">
                X: {Math.round(mapBounds.minX).toLocaleString()} to {Math.round(mapBounds.maxX).toLocaleString()}
              </span>
              <span className="rounded-full border border-th-border/80 bg-th-bg/95 px-2.5 py-0.5">
                Y: {Math.round(mapBounds.minY).toLocaleString()} to {Math.round(mapBounds.maxY).toLocaleString()}
              </span>
            </div>

            {/* Zoom controls */}
            <div className="absolute bottom-4 right-4 flex items-center gap-1" onClick={event => event.stopPropagation()}>
              {zoom.scale > 1 ? (
                <span className="mr-1 rounded-full border border-th-border/80 bg-th-bg/95 px-2.5 py-1 text-[10px] text-th-text-m">
                  {Math.round(zoom.scale * 100)}%
                </span>
              ) : null}
              <button type="button" onClick={zoom.zoomIn} className="map-zoom" aria-label="Zoom in">
                <Plus className="h-3.5 w-3.5" />
              </button>
              <button type="button" onClick={zoom.zoomOut} className="map-zoom" aria-label="Zoom out">
                <Minus className="h-3.5 w-3.5" />
              </button>
              {zoom.scale > 1 ? (
                <button type="button" onClick={zoom.resetZoom} className="map-zoom" aria-label="Reset zoom">
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

          </div>
        ) : (
          <div
            className="relative w-full overflow-hidden rounded-3xl border border-amber-500/15 bg-[linear-gradient(180deg,rgba(51,26,11,0.78)_0%,rgba(15,23,42,0.96)_100%)] p-2"
            style={{ aspectRatio: '1 / 1' }}
          >
            {normalizedPlayers.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 24, right: 24, bottom: 24, left: 12 }}>
                  <CartesianGrid stroke="rgba(251, 191, 36, 0.14)" strokeDasharray="4 4" />
                  <XAxis
                    type="number"
                    dataKey="x"
                    domain={[bounds.minX, bounds.maxX]}
                    tick={{ fill: '#cbd5e1', fontSize: 12 }}
                    tickFormatter={(value) => Math.round(value).toLocaleString()}
                    stroke="rgba(245, 158, 11, 0.45)"
                  />
                  <YAxis
                    type="number"
                    dataKey="y"
                    domain={[bounds.minY, bounds.maxY]}
                    tick={{ fill: '#cbd5e1', fontSize: 12 }}
                    tickFormatter={(value) => Math.round(value).toLocaleString()}
                    stroke="rgba(245, 158, 11, 0.45)"
                  />
                  <ZAxis type="number" dataKey="sessionSeconds" range={[80, 360]} />
                  <Tooltip cursor={{ stroke: '#f59e0b', strokeOpacity: 0.2 }} content={<PlayerPositionTooltip />} />
                  <Scatter data={normalizedPlayers}>
                    {normalizedPlayers.map((player) => (
                      <Cell key={player.steamId} fill={player.fill} stroke="#f8fafc" strokeOpacity={0.75} />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            ) : null}

            {normalizedPlayers.length === 0 ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
                <div className="rounded-full border border-amber-500/20 bg-amber-500/10 p-4 text-amber-600 dark:text-amber-300">
                  <LocateFixed className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-lg font-semibold text-th-text">{emptyMessage}</p>
                  <p className="mt-2 max-w-md text-sm text-th-text-m">Switch back to Tactical view once live coordinates begin flowing again.</p>
                </div>
              </div>
            ) : (
              <div className="pointer-events-none absolute bottom-4 left-4 flex flex-wrap gap-2 text-xs text-th-text-s">
                <span className="rounded-full border border-amber-500/20 bg-th-bg/95 px-3 py-1">Survival <span className="ml-2 inline-block h-2.5 w-2.5 rounded-full bg-[#f59e0b]" /></span>
                <span className="rounded-full border border-amber-500/20 bg-th-bg/95 px-3 py-1">Overmap <span className="ml-2 inline-block h-2.5 w-2.5 rounded-full bg-[#60a5fa]" /></span>
                <span className="rounded-full border border-amber-500/20 bg-th-bg/95 px-3 py-1">DeepDesert <span className="ml-2 inline-block h-2.5 w-2.5 rounded-full bg-[#fb923c]" /></span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Player coordinate cards with teleport-to-player buttons */}
      {normalizedPlayers.length > 0 ? (
        <div className="border-t border-th-border-m/80 p-panel">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-th-text-m">Player Coordinates</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {normalizedPlayers.map((player) => (
              <div
                key={player.steamId}
                className="flex items-center gap-3 rounded-2xl border border-th-border-m/60 bg-th-surface-s/30 px-4 py-2.5"
              >
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: player.fill }} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-th-text">{player.name}</p>
                  <p className="mt-0.5 font-mono text-[10px] text-th-text-m">
                    X: {Math.round(player.x).toLocaleString()} &bull; Y: {Math.round(player.y).toLocaleString()}{player.z !== null ? ` • Z: ${Math.round(player.z).toLocaleString()}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setTeleportTarget({ x: player.x, y: player.y, z: player.z ?? 0, label: `${player.name}'s location` });
                    setTeleportResult(null);
                  }}
                  className="shrink-0 rounded-lg border border-th-border-m/60 p-1.5 text-th-text-m transition-colors hover:border-cyan-500/30 hover:bg-cyan-500/10 hover:text-cyan-400"
                  title={`Set teleport pin at ${player.name}'s location`}
                >
                  <MapPin className="h-3.5 w-3.5" />
                </button>
                <span className="shrink-0 text-[10px] text-th-text-m">{formatSessionDuration(player.sessionSeconds)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {teleportTarget && viewMode === 'tactical' && (
        <Modal labelledBy="teleport-title" onCancel={closeTeleport}>
          <TeleportDialog
            target={teleportTarget}
            result={teleportResult}
            candidates={teleportCandidates}
            onTeleport={handleTeleport}
            onBookmark={() => {
              const pin = JSON.stringify(teleportTarget);
              setBookmarks([pin, ...bookmarks.filter(value => value !== pin)].slice(0, 12));
              closeTeleport();
            }}
            onClose={closeTeleport}
            teleporting={teleporting}
          />
        </Modal>
      )}
      <ConfirmDialog
        open={!!pendingVehicleTp}
        title={`Teleport ${pendingVehicleTp?.vehicle.vehicle_type ?? 'vehicle'} #${pendingVehicleTp?.vehicle.actor_id ?? ''}?`}
        message={
          pendingVehicleTp
            ? `Move it to X ${Math.round(pendingVehicleTp.x).toLocaleString()}, Y ${Math.round(pendingVehicleTp.y).toLocaleString()}.`
            : ''
        }
        confirmLabel="Teleport vehicle"
        onCancel={() => setPendingVehicleTp(null)}
        onConfirm={() => {
          const pending = pendingVehicleTp;
          setPendingVehicleTp(null);
          if (!pending) return;
          void (async () => {
            setVehicleTeleporting(pending.vehicle.actor_id);
            setTeleportResult(null);
            try {
              await apiClient.teleportVehicle(HAGGA_BASIN_MAP_NAME, pending.vehicle.actor_id, pending.x, pending.y);
              setTeleportResult({ success: true, message: `Vehicle #${pending.vehicle.actor_id} teleported.` });
              setVehicleTeleportTarget(null);
              setSelectedVehicle(null);
              void refetchVehicles();
            } catch (err) {
              setTeleportResult({ success: false, message: err instanceof Error ? err.message : 'Vehicle teleport failed' });
            } finally {
              setVehicleTeleporting(null);
            }
          })();
        }}
      />
    </section>
  );
}
