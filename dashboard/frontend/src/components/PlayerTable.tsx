'use client';

import Link from 'next/link';
import { Modal } from './Modal';
import { useAccess } from './RoleAccess';
import { usePreference } from '@/hooks/usePreference';
import { Ban, Search, ShieldX } from 'lucide-react';
import { useMemo, useState } from 'react';

import type { Player } from '@/lib/types';
import { cn } from '@/lib/utils';

type SortKey = 'name' | 'steamId' | 'map' | 'sessionSeconds';

interface PlayerTableProps {
  players: Player[];
  onBan?: (player: Player) => void;
  onKick?: (player: Player) => void;
  selectedSteamIds?: Set<string>;
  onToggleSelect?: (steamId: string) => void;
}

function formatSession(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

export function PlayerTable({ players, onBan, onKick, selectedSteamIds, onToggleSelect }: PlayerTableProps) {
  const { edit } = useAccess();
  const [query, setQuery] = usePreference<string>('players-filter', '', 'q');
  const [selected, select] = useState<Player | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [ascending, setAscending] = useState(true);

  const filtered = useMemo(() => {
    const lowered = query.trim().toLowerCase();
    const next = players.filter((player) => {
      return [player.name, player.steamId, player.map].some((value) => value.toLowerCase().includes(lowered));
    });

    next.sort((left, right) => {
      const a = left[sortKey];
      const b = right[sortKey];
      if (typeof a === 'number' && typeof b === 'number') {
        return ascending ? a - b : b - a;
      }
      return ascending ? String(a).localeCompare(String(b)) : String(b).localeCompare(String(a));
    });

    return next;
  }, [ascending, players, query, sortKey]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setAscending((current) => !current);
      return;
    }

    setSortKey(key);
    setAscending(true);
  };

  return (
    <div className="glass-panel overflow-hidden">
      {selected && <Modal labelledBy="player-details" onCancel={() => select(null)}>
        <div className="w-[min(25rem,calc(100vw-2rem))] space-y-4 p-panel wrap-anywhere">
          <h2 id="player-details" className="text-xl font-semibold">{selected.name}</h2>
          <p>{selected.map} · {formatSession(selected.sessionSeconds)}</p>
          <p>Steam ID · {selected.steamId}</p>
          <nav className="flex flex-wrap gap-2">
            <Link className="dune-button-muted" href={'/characters?q=' + encodeURIComponent(selected.name)}>Character</Link>
            <Link className="dune-button-muted" href="/moderation">Moderation</Link>
            <Link className="dune-button-muted" href="/maps">Maps</Link>
          </nav>
          <button className="dune-button" onClick={() => select(null)}>Close</button>
        </div>
      </Modal>}
      <div className="border-b border-th-border-m/80 p-panel">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-th-text-m" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="dune-input pl-11"
            placeholder="Name, ID or map"
            aria-label="Search players"
            name="player-search"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </div>
      {filtered.length > 0 && <div className="min-w-0 overflow-x-auto">
        <table className="min-w-full divide-y divide-th-border-m text-left text-sm">
          <thead className="bg-th-surface-s/50 text-xs text-th-text-m">
            <tr>
              {onToggleSelect && (
                <th className="w-10 px-3 py-3 font-medium">
                  <span className="sr-only">Select</span>
                </th>
              )}
              {[
                ['name', 'Name'],
                ['steamId', 'Steam ID'],
                ['map', 'Map'],
                ['sessionSeconds', 'Session Time'],
              ].map(([key, label]) => (
                <th key={key} className="px-panel py-1 font-medium" aria-sort={sortKey === key ? (ascending ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => toggleSort(key as SortKey)} className="inline-flex min-h-11 items-center gap-2 transition-colors hover:text-th-text-s">
                    {label}
                    <span className={cn('text-[10px]', sortKey === key ? 'text-amber-600 dark:text-amber-300' : 'text-th-border')}>{sortKey === key ? (ascending ? '▲' : '▼') : '•'}</span>
                  </button>
                </th>
              ))}
              <th className="px-panel py-3 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-th-border-m/80">
            {filtered.map((player) => (
                <tr key={player.steamId} className="transition-colors hover:bg-th-surface-s/50">
                  {onToggleSelect && (
                    <td className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        checked={selectedSteamIds?.has(player.steamId) ?? false}
                        onChange={() => onToggleSelect(player.steamId)}
                        className="h-4 w-4 rounded border-th-border bg-th-surface accent-amber-500"
                        aria-label={`Select ${player.name}`}
                      />
                    </td>
                  )}
                  <td className="px-panel py-3 font-medium text-th-text"><button className="py-2 text-th-accent hover:underline" onClick={() => select(player)}>{player.name}</button></td>
                  <td className="px-panel py-3 text-th-text-s">{player.steamId}</td>
                  <td className="px-panel py-3 text-th-text-s">{player.map}</td>
                  <td className="px-panel py-3 tabular-nums text-th-text-s">{formatSession(player.sessionSeconds)}</td>
                  <td className="px-panel py-3">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="dune-button-muted px-3 py-2 text-xs"
                        onClick={() => onKick?.(player)}
                        disabled={!edit || !onKick}
                      >
                        <ShieldX className="mr-1.5 h-3.5 w-3.5" /> Kick
                      </button>
                      <button type="button" className="dune-button-muted px-3 py-2 text-xs text-th-accent-danger" disabled={!edit || !onBan} onClick={() => onBan?.(player)}>
                        <Ban className="mr-1.5 h-3.5 w-3.5" /> Ban
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>}
      {filtered.length === 0 ? (
        <p className="px-panel py-7 text-center text-sm leading-6 text-th-text-m sm:py-9" role="status">
          {query.trim() ? (
            <>No matching players. <button type="button" className="min-h-11 text-th-accent underline" onClick={() => setQuery('')}>Clear search</button></>
          ) : 'No players online. New connections will appear here automatically.'}
        </p>
      ) : null}
    </div>
  );
}
