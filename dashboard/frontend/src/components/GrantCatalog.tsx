'use client';

import { Boxes, Coins, Heart, Package, Star, Plus, Shirt, Wrench, Shield, Car, Gem, Tent, Palette, X } from 'lucide-react';

import { GRANT_GROUPS, type GrantItemRef } from '@/lib/grant-catalog';

interface GrantCatalogProps {
  category: string;
  categories: ReactNode;
  granting: boolean;
  onGrantItem: (templateId: string, quantity: number) => void;
  onGrantBatch: (items: GrantItemRef[], onComplete?: (remaining: GrantItemRef[]) => void) => void;
  onGrantSolari: (amount: number) => void;
  onSetHealth: (hp: number) => void;
}

import { apiClient } from '@/lib/api';
import useSWR from 'swr';
import { type ReactNode, useEffect, useState } from 'react';
import { usePreference } from '@/hooks/usePreference';

const icons = { combat: Shield, tools: Wrench, vehicles: Car, apparel: Shirt, cosmetics: Palette, materials: Gem, survival: Tent };
const groups = GRANT_GROUPS.map(group => ({ ...group, entries: group.entries.map((entry, i) => ({
  entry, id: [group.catId, group.title, i, entry.label].join('/'),
})) }));

export function GrantCatalog({ categories, category, granting, onGrantBatch, onGrantItem, onGrantSolari, onSetHealth }: GrantCatalogProps) {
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
  const [debounced, setDebounced] = useState('');
  const term = query.trim();
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 220);
    return () => clearTimeout(timer);
  }, [term]);
  const pending = !!term && term !== debounced;
  const lookup = term || (mode === 'browse' ? '*' : '');
  const { data, error, isLoading, mutate } = useSWR(
    lookup && !pending ? ['grant-templates', lookup] : null,
    () => apiClient.searchItemTemplates(lookup),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const terms = term.split(/\s+/).map(normalize).filter(Boolean);
  const visible = groups.map(group => ({
    ...group,
    entries: group.entries.filter(({ entry, id }) => {
      if (!term) {
        if (mode === 'favorites') return stars.includes(id);
        if (mode === 'recent') return recent.includes(id);
        return mode === 'category' && group.catId === category;
      }
      const text = normalize(id + ' ' + (entry.kind === 'item' ? entry.templateId : ''));
      return terms.length && terms.every(word => text.includes(word));
    }),
  })).filter(group => group.entries.length);
  const shown = new Set(visible.flatMap(group => group.entries.map(({ entry }) =>
    entry.kind === 'item' ? entry.templateId.toLowerCase() : '')));
  const matches = (data?.templates ?? []).filter(item => !shown.has(item.id.toLowerCase()));
  const sections = new Map<string, typeof matches>();
  for (const item of matches) {
    const title = term ? 'Matching items' : item.category || 'Other templates';
    const section = sections.get(title);
    if (section) section.push(item);
    else sections.set(title, [item]);
  }
  for (const [title, items] of sections) {
    visible.unshift({
      catId: 'templates',
      title,
      entries: items.map(item => ({
        id: 'template/' + item.id,
        entry: { kind: 'item', templateId: item.id, quantity: 1, label: item.name || item.id },
      })),
    });
  }
  if (term && !pending && !isLoading && !shown.has(term.toLowerCase()) &&
      !matches.some(item => item.id.toLowerCase() === term.toLowerCase())) {
    visible.push({
      catId: 'templates', title: 'Use exact template ID',
      entries: [{ id: 'custom/' + term, entry: { kind: 'item', templateId: term, quantity: 1, label: term } }],
    });
  }
  return <div id="grant-presets" className="mt-4 space-y-3">
    <div className="grid grid-cols-3 items-center gap-2 sm:flex sm:flex-wrap">
      <input id="item-lookup" type="search" className="dune-input col-span-3 min-w-0 sm:flex-1 sm:basis-56"
        aria-label="Search items and templates" placeholder="Search by name or ID"
        value={query} onChange={event => search(event.target.value)} />
      {['browse', 'favorites', 'recent'].map(value => (
        <button type="button" key={value} className="dune-button-muted flex-1 whitespace-nowrap px-2 text-xs sm:flex-none sm:px-3 sm:text-sm aria-pressed:border-th-accent aria-pressed:text-th-accent"
          aria-pressed={!term && value === mode}
          onClick={() => { filter(value === mode && !term ? 'category' : value); search(''); }}>
          {value === 'browse' ? 'Browse all' : value === 'favorites' ? 'Favorites' : 'Recent'}
        </button>
      ))}
    </div>
    {!term && mode === 'category' ? categories : (
      <button type="button" className="min-h-11 text-sm text-th-accent underline"
        onClick={() => { search(''); filter('category'); }}>Back to categories</button>
    )}
    {(pending || isLoading) && <p role="status" className="text-sm">Searching templates…</p>}
    {!pending && error && <p role="alert">Template search unavailable. <button className="underline" onClick={() => void mutate()}>Retry</button></p>}
    {queue.length > 0 && <section className="rounded-xl border border-th-border-m p-3 text-sm">
      <h3 className="font-semibold">Pending selection · {queue.length}</h3>
      {queue.map((item, i) => <div key={i} className="flex items-center justify-between gap-2 py-1 wrap-anywhere"><input type="number" min={1} max={10000} aria-label={'Selected quantity for ' + item.templateId}
          className="dune-input w-20" disabled={granting || !!item.requestId} value={item.quantity || ''}
          onChange={event => update(list => list.map((row, index) => index === i ? { ...row, quantity: Number(event.target.value) } : row))} />
        <span className="min-w-0 flex-1">{item.templateId}</span>
        <button type="button" className="dune-button-muted" disabled={granting} aria-label={'Remove ' + item.templateId} onClick={() => update(list => list.filter((_, j) => i !== j))}><X className="size-4" /></button></div>)}
      <button type="button" disabled={granting || queue.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10000)} className="dune-button mt-2" onClick={() => onGrantBatch(queue, update)}>Review selection</button>
    </section>}
    {!visible.length && !pending && !isLoading && !error && <p role="status">No matching items.</p>}
    {visible.map(group => <section key={group.catId + group.title} className="border-t border-th-border-m pt-3">
      <h3 className={group.catId === 'quick' ? 'sr-only' : 'text-sm font-semibold'}>{group.title}</h3>
      {group.catId === 'quick' && <p className="text-xs text-th-text-m">Select an item to review the grant.</p>}
      {group.catId !== 'quick' && group.description && <p className="mt-1 text-sm text-th-text-m">{group.description}</p>}
      <div className={group.catId === 'quick' ? 'mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2' : 'mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,21rem),1fr))] gap-2'}>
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
          return <div key={id} className={`flex min-w-0 flex-wrap items-center justify-end gap-1 rounded-xl border border-th-border-m p-1 ${group.catId === 'quick' && entry.kind === 'item' ? 'sm:col-span-2' : ''}`}>
            <button type="button" className="flex min-h-11 min-w-0 flex-[1_0_7rem] items-center gap-1.5 rounded-lg px-1 sm:px-2 text-left text-sm hover:bg-th-surface-s disabled:opacity-50" disabled={disabled} onClick={run}
              title={entry.kind === 'item' ? entry.templateId : entry.label}>
              <Icon className={`size-4 shrink-0 ${entry.kind === 'health' ? 'text-rose-700 dark:text-rose-300' : 'text-th-accent'}`} aria-hidden /><span className="wrap-anywhere">{entry.kind === 'item' && group.catId !== 'templates' ? entry.label.replace(/^\d[\d,]*\s+/, '') : entry.label}</span>
            </button>
            {entry.kind === 'item' && <>
              <input type="number" min={1} max={10000} aria-label={'Quantity for ' + entry.label} required title="Whole number from 1 to 10,000" className="dune-input min-w-0 max-w-[4.25rem] px-1 sm:max-w-20 sm:px-2 invalid:border-red-500" value={amount} onChange={e => change({ ...amounts, [id]: e.target.value })} />
              <button type="button" className="dune-button-muted size-11 shrink-0 p-0" aria-label={'Add ' + entry.label + ' to selection'} disabled={disabled || queue.some(item => item.templateId === entry.templateId)} onClick={() => { touch(); update(current => current.some(item => item.templateId === entry.templateId) ? current : [...current, { templateId: entry.templateId, quantity: qty }]); }}><Plus className="size-4" /></button>
            </>}
            {group.catId !== 'templates' && <button type="button" className="dune-button-muted size-11 shrink-0 p-0 aria-pressed:text-th-accent" aria-label={'Favorite ' + entry.label} aria-pressed={stars.includes(id)} onClick={() => star(stars.includes(id) ? stars.filter(v => v !== id) : [...stars, id])}><Star className="size-4" fill={stars.includes(id) ? 'currentColor' : 'none'} /></button>}
          </div>;
        })}
      </div>
    </section>)}
  </div>;
}
