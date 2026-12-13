'use client';

import { useState, type Dispatch, type SetStateAction } from 'react';
import { Bookmark, Trash2, X } from 'lucide-react';
import { usePreference } from '@/hooks/usePreference';
import type { GrantItemRef } from '@/lib/grant-catalog';

interface Preset { name: string; items: GrantItemRef[] }

function readPreset(raw: string): Preset[] {
  try {
    const value = JSON.parse(raw);
    if (typeof value?.name !== 'string' || !Array.isArray(value.items) || !value.items.length) return [];
    if (!value.items.every((item: GrantItemRef) => typeof item?.templateId === 'string' &&
      item.templateId.trim() && Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 10000)) return [];
    return [{ name: value.name, items: value.items.map(copyItem) }];
  } catch { return []; }
}

// Never reuse a recipient or a previous delivery's request ID in a preset.
function copyItem({ templateId, quantity }: GrantItemRef) { return { templateId, quantity }; }

export function GrantSelection({ queue, update, granting, review }: {
  queue: GrantItemRef[];
  update: Dispatch<SetStateAction<GrantItemRef[]>>;
  granting: boolean;
  review: (items: GrantItemRef[], complete: (remaining: GrantItemRef[]) => void) => void;
}) {
  const [stored, save] = usePreference<string[]>('grant-presets', []);
  const [name, rename] = useState('');
  const presets = stored.flatMap(readPreset);
  const valid = queue.length > 0 && queue.every(i => Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= 10000);
  const taken = presets.some(p => p.name.toLowerCase() === name.trim().toLowerCase());
  if (!queue.length && !presets.length) return null;

  return <section aria-label="Item selection" className="rounded-xl border border-th-border bg-th-bg p-3 text-sm">
    {presets.length > 0 && <details>
      <summary className="font-medium">Saved presets ({presets.length})</summary>
      {presets.map(p => <div key={p.name} className="flex items-center justify-between gap-2">
        <button type="button" disabled={granting || !!queue.length} className="min-h-11 text-left text-th-accent wrap-anywhere disabled:text-th-text-m"
          onClick={() => update(p.items)}>{p.name} · {p.items.length}</button>
        <button type="button" className="dune-button-muted size-11 shrink-0 p-0" aria-label={'Delete ' + p.name}
          onClick={() => save(presets.filter(v => v.name !== p.name).map(v => JSON.stringify(v)))}><Trash2 className="size-4" /></button>
      </div>)}
      {!!queue.length && <p className="text-th-text-m">Clear your selection before loading another preset.</p>}
    </details>}
    {!!queue.length && <>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold" aria-live="polite">Selected ({queue.length})</h3>
        <button type="button" className="min-h-11 text-th-accent" disabled={granting} onClick={() => update([])}>Clear all</button>
      </div>
      <div className="max-h-52 overflow-y-auto">
        {queue.map((item, i) => <div key={item.templateId} className="flex items-center gap-2 py-1 wrap-anywhere">
          <input type="number" min={1} max={10000} aria-label={'Selected quantity for ' + item.templateId}
            className="dune-input w-20 px-2" disabled={granting || !!item.requestId} value={item.quantity || ''}
            onChange={event => update(list => list.map((row, index) => index === i ? { ...row, quantity: Number(event.target.value) } : row))} />
          <span className="min-w-0 flex-1">{item.templateId}</span>
          <button type="button" className="dune-button-muted size-11 p-0" disabled={granting} aria-label={'Remove ' + item.templateId}
            onClick={() => update(list => list.filter((_, j) => i !== j))}><X className="size-4" /></button>
        </div>)}
      </div>
      {!valid && <p role="alert">Use whole quantities from 1 to 10,000.</p>}
      <details>
        <summary className="text-th-accent">Save as preset</summary>
        <form className="flex flex-wrap gap-2 pb-3" onSubmit={event => {
          event.preventDefault();
          if (!valid || !name.trim() || taken || granting) return;
          save([...stored, JSON.stringify({ name: name.trim(), items: queue.map(copyItem) })]);
          rename('');
        }}>
          <input className="dune-input min-w-0 flex-1 basis-36" aria-label="Preset name" placeholder="Preset name" maxLength={48} value={name} onChange={e => rename(e.target.value)} />
          <button className="dune-button-muted gap-2" disabled={!name.trim() || taken || !valid || granting}><Bookmark className="size-4" />Save preset</button>
          {taken && <p role="status">Choose another name.</p>}
          <p className="w-full text-xs text-th-text-m">Saved on this device without recipient details.</p>
        </form>
      </details>
      <button type="button" disabled={granting || !valid} className="dune-button w-full" onClick={() => review(queue, update)}>Review selection</button>
    </>}
  </section>;
}
