'use client';

import { Boxes, Coins, Heart, Package, Star, Plus, Shirt, Wrench, Shield, Car, Gem, Tent, Palette, X } from 'lucide-react';

import { GRANT_GROUPS, type GrantItemRef } from '@/lib/grant-catalog';

interface GrantCatalogProps {
  category: string;
  granting: boolean;
  onGrantItem: (templateId: string, quantity: number) => void;
  onGrantBatch: (items: GrantItemRef[], onComplete?: (remaining: GrantItemRef[]) => void) => void;
  onGrantSolari: (amount: number) => void;
  onSetHealth: (hp: number) => void;
}

import { useState } from 'react';
import { usePreference } from '@/hooks/usePreference';

const icons = { combat: Shield, tools: Wrench, vehicles: Car, apparel: Shirt, cosmetics: Palette, materials: Gem, survival: Tent };
const groups = GRANT_GROUPS.map(group => ({ ...group, entries: group.entries.map((entry, i) => ({
  entry, id: [group.catId, group.title, i, entry.label].join('/'),
})) }));

export function GrantCatalog({ category, granting, onGrantBatch, onGrantItem, onGrantSolari, onSetHealth }: GrantCatalogProps) {
  const [query, search] = useState('');
  const [mode, filter] = useState('category');
  const [stars, star] = usePreference<string[]>('grant-stars', []);
  const [recent, remember] = usePreference<string[]>('grant-recent', []);
  const [queue, update] = useState<GrantItemRef[]>([]);
  const [amounts, change] = useState<Record<string, string>>({});
  const [lastCategory, switchCategory] = useState(category);
  if (category !== lastCategory) {
    switchCategory(category);
    filter('category');
    search('');
  }
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  const visible = groups.map(group => ({ ...group, entries: group.entries.filter(({ entry, id }) =>
    (mode === 'favorites' ? stars.includes(id) : mode === 'recent' ? recent.includes(id) : terms.length > 0 || group.catId === category)
    && terms.every(term => normalize(id + ' ' + (entry.kind === 'item' ? entry.templateId : '')).includes(term))
  ) })).filter(group => group.entries.length);
  return <div id="grant-presets" className="mt-5 space-y-4">
    <div className="flex flex-wrap gap-2">
      <input type="search" className="dune-input min-w-0 flex-1 basis-48" aria-label="Search grant presets" placeholder="Search all presets" value={query} onChange={e => search(e.target.value)} />
      {['category', 'favorites', 'recent'].map(value => <button type="button" key={value} className="dune-button-muted capitalize aria-pressed:text-th-accent" aria-pressed={value === mode} onClick={() => { filter(value); search(''); }}>{value[0].toUpperCase() + value.slice(1)}</button>)}
    </div>
    {queue.length > 0 && <section className="rounded-xl border border-th-border-m p-3 text-sm">
      <h3 className="font-semibold">Pending selection · {queue.length}</h3>
      {queue.map((item, i) => <div key={i} className="flex items-center justify-between gap-2 py-1 wrap-anywhere"><input type="number" min={1} max={10000} aria-label={'Selected quantity for ' + item.templateId}
          className="dune-input w-20" disabled={granting || !!item.requestId} value={item.quantity || ''}
          onChange={event => update(list => list.map((row, index) => index === i ? { ...row, quantity: Number(event.target.value) } : row))} />
        <span className="min-w-0 flex-1">{item.templateId}</span>
        <button type="button" className="dune-button-muted" disabled={granting} aria-label={'Remove ' + item.templateId} onClick={() => update(list => list.filter((_, j) => i !== j))}><X className="size-4" /></button></div>)}
      <button type="button" disabled={granting || queue.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000)} className="dune-button mt-2" onClick={() => onGrantBatch(queue, update)}>Review selection</button>
    </section>}
    {!visible.length && <p role="status">No matching presets. Select Category to browse.</p>}
    {visible.map(group => <section key={group.catId + group.title} className="border-t border-th-border-m pt-4">
      <h3 className="text-sm font-semibold">{group.title}</h3>
      {group.description && <p className="mt-1 text-sm text-th-text-m">{group.description}</p>}
      <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,17rem),1fr))] gap-2">
        {group.entries.map(({ entry, id }) => {
          const Icon = entry.kind === 'solari' ? Coins : entry.kind === 'health' ? Heart : entry.kind === 'batch' ? Boxes : icons[group.catId as keyof typeof icons] ?? Package;
          const amount = amounts[id] ?? (entry.kind === 'item' ? String(entry.quantity) : '1');
          const qty = Number(amount);
          const disabled = granting || !Number.isInteger(qty) || qty < 1 || qty > 10000;
          const touch = () => remember(list => [id, ...list.filter(v => v !== id)].slice(0, 12));
          const run = () => {
            touch();
            if (entry.kind === 'item') onGrantItem(entry.templateId, qty);
            else if (entry.kind === 'batch') onGrantBatch(entry.items);
            else if (entry.kind === 'solari') onGrantSolari(entry.amount);
            else onSetHealth(entry.hp);
          };
          return <div key={id} className="flex min-w-0 flex-wrap items-center gap-1 rounded-xl border border-th-border-m p-1">
            <button type="button" className="dune-button-muted min-w-0 flex-1 basis-32 justify-start gap-2 whitespace-normal text-left text-sm" disabled={disabled} onClick={run}>
              <Icon className="size-4 shrink-0 text-th-accent" aria-hidden /><span className="wrap-anywhere">{entry.kind === 'item' ? entry.label.replace(/^\d[\d,]*\s+/, '') : entry.label}</span>
            </button>
            {entry.kind === 'item' && <>
              <input type="number" min={1} max={10000} aria-label={'Quantity for ' + entry.label} required title="Whole number from 1 to 10,000" className="dune-input max-w-20 px-2 invalid:border-red-500" value={amount} onChange={e => change({ ...amounts, [id]: e.target.value })} />
              <button type="button" className="dune-button-muted size-10 p-0" aria-label={'Add ' + entry.label + ' to selection'} disabled={disabled || queue.some(item => item.templateId === entry.templateId)} onClick={() => { touch(); update(current => current.some(item => item.templateId === entry.templateId) ? current : [...current, { templateId: entry.templateId, quantity: qty }]); }}><Plus className="size-4" /></button>
            </>}
            <button type="button" className="dune-button-muted size-10 p-0 aria-pressed:text-th-accent" aria-label={'Favorite ' + entry.label} aria-pressed={stars.includes(id)} onClick={() => star(stars.includes(id) ? stars.filter(v => v !== id) : [...stars, id])}><Star className="size-4" fill={stars.includes(id) ? 'currentColor' : 'none'} /></button>
          </div>;
        })}
      </div>
    </section>)}
  </div>;
}
