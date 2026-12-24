'use client';

import { WindowedItems } from '@/components/WindowedItems';

import Link from 'next/link';
import useSWR from 'swr';
import { Ban, MapPin, ShieldX, X } from 'lucide-react';

import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';
import { grantItemName } from '@/lib/grant-catalog';
import type { Player } from '@/lib/types';
import { Modal } from './Modal';
import { ApiError } from './ApiError';
import { useAccess } from './RoleAccess';

export function PlayerDetails({ player, duration, close, kick, ban }: {
  player: Player;
  duration: string;
  close: () => void;
  kick?: () => void;
  ban?: () => void;
}) {
  const { edit } = useAccess();
  const positions = useApiSWR('api/players/positions', () => apiClient.getPlayerPositions(), { refreshInterval: 10_000 });
  const position = positions.data?.find(p => p.steamId === player.steamId && p.map === player.map);
  const roster = useSWR('api/characters', () => apiClient.getCharacters());
  // Names can collide. Only fetch inventory for one unambiguous account match.
  const matches = roster.data?.filter(c =>
    [c.id, c.metadata?.steamId, c.metadata?.steam_id].some(id => id === player.steamId));
  const character = matches?.length === 1 ? matches[0] : undefined;
  const inventory = useSWR(character ? ['character-inventory', character.id] as const : null,
    async ([, id]) => (await apiClient.getCharacterInventory(id)).inventories);
  const items = Object.values(inventory.data ?? {}).flat();
  const location = (!positions.error && position) || player.position || player;
  const coords = [location.x, location.y, location.z];
  const query = encodeURIComponent(character?.id ?? player.name);
  return <Modal drawer labelledBy="player-details" onCancel={close}>
    <div className="space-y-section p-panel text-sm wrap-anywhere">
      <div className="flex items-center justify-between gap-3">
        <h2 id="player-details" className="text-xl font-semibold">{player.name}</h2>
        <button className="dune-button-muted size-11 shrink-0 p-0" aria-label="Close" onClick={close}><X className="size-5" /></button>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 tabular-nums [&>dt]:text-th-text-m">
        <dt>Steam ID</dt><dd>{player.steamId}</dd>
        <dt>Session</dt><dd>{duration}</dd>
        <dt>Location</dt><dd>{player.map}{coords.every(Number.isFinite) && <div>{coords.map(n => Math.round(n!)).join(', ')}</div>}</dd>
        {player.clan && <><dt>Clan</dt><dd>{player.clan}</dd></>}
      </dl>
      <Link className="dune-button-muted gap-2" href="/maps#basin"><MapPin className="size-4" />Open map</Link>
      <section className="space-y-3 border-t border-th-border-m pt-4">
        <h3 className="text-lg font-semibold">Character and inventory</h3>
        <ApiError compact error={roster.error} title="Couldn’t load characters" onRetry={() => void roster.mutate()} />
        <ApiError compact error={inventory.error} title="Inventory unavailable" onRetry={() => void inventory.mutate()} />
        {roster.isLoading || inventory.isLoading ? <p role="status">Checking inventory…</p> :
          character ? <>
            <p>{character.name} · {character.id}</p>
            {!inventory.error && (items.length ? <WindowedItems items={items} label="Saved inventory" className="max-h-64 divide-y divide-th-border-m overflow-y-auto"
              render={(item, i) => <div key={i} className="flex justify-between gap-3 py-2">
                <span className="min-w-0 wrap-anywhere">
                  <span className="block">{grantItemName(item.template_id)}</span>
                  <span className="block text-xs text-th-text-m">{item.template_id}</span>
                </span><span className="shrink-0 tabular-nums">×{item.stack_size}</span>
              </div>} /> : <p>No saved items.</p>)}
          </> : !roster.error && <p className="text-th-text-m">No unique account match. Check the character roster before granting items.</p>}
        <Link className="dune-button-muted" href={'/characters?q=' + query}>{character ? 'Open character' : 'Search characters'}</Link>
      </section>
      <div className="flex flex-wrap gap-2 border-t border-th-border-m pt-4">
        <button className="dune-button-muted gap-2" disabled={!edit || !kick} onClick={kick}><ShieldX className="size-4" />Kick</button>
        <button className="dune-button-muted gap-2 text-th-accent-danger" disabled={!edit || !ban} onClick={ban}><Ban className="size-4" />Ban</button>
        {!edit && <p className="text-th-text-m">Moderation requires editor access.</p>}
      </div>
    </div>
  </Modal>;
}
