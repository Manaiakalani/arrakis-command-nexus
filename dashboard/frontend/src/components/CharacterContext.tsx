import { useState } from 'react';
import useSWR from 'swr';
import { apiClient } from '@/lib/api';
import type { CharacterRecord } from '@/lib/types';

export function CharacterContext({ current, roster }: { current: CharacterRecord; roster: CharacterRecord[] }) {
  const [compare, setCompare] = useState('');
  const [open, setOpen] = useState(false);
  const { data, error } = useSWR(open ? 'recent-audit' : null, () => apiClient.recentActivity(), { refreshInterval: 30000 });
  const other = useSWR(open && compare ? ['compare', compare] : null, () => apiClient.getCharacter(compare));
  const changes = data?.entries?.filter(e => String(e.details?.character_id ?? e.details?.characterId) === current.id);
  return <details className="mb-4 text-sm" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary className="cursor-pointer py-2 text-th-accent">Compare stats and review recent activity</summary>
    <select className="dune-input" aria-label="Compare character" value={compare} onChange={e => setCompare(e.target.value)}>
      <option value="">Choose another character</option>
      {roster.filter(c => c.id !== current.id).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
    {other.error ? <p>Comparison unavailable.</p> : other.isLoading ? <p>Loading stats…</p> : other.data && <table className="w-full table-fixed text-left wrap-anywhere"><thead><tr><th>Stat</th><th>{current.name}</th><th>{other.data.name}</th></tr></thead>
      <tbody>{Object.entries(current.stats ?? {}).map(([key, value]) => <tr key={key}><th>{key}</th><td>{String(value ?? '—')}</td><td>{String(other.data?.stats?.[key] ?? '—')}</td></tr>)}</tbody></table>}
    <p className="mt-3 font-semibold">Recent changes</p>
    {error ? 'Activity unavailable.' : !data ? 'Loading…' : changes?.length ? changes.map(e => <p key={e.id}>{e.action} · {e.performed_by} · {e.created_at}</p>) : 'No matches in the last 25 audit events.'}
  </details>;
}
