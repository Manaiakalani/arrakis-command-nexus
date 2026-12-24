'use client';

import { useState, type Dispatch, type SetStateAction } from 'react';
import { Bookmark, Pencil, Trash2, X } from 'lucide-react';
import { Modal } from './Modal';
import { usePreference } from '@/hooks/usePreference';
import { grantItemName, type GrantItemRef } from '@/lib/grant-catalog';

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

type SelectionProps = {
  recipient: string;
  queue: GrantItemRef[];
  update: Dispatch<SetStateAction<GrantItemRef[]>>;
  granting: boolean;
  review: (items: GrantItemRef[], complete: (remaining: GrantItemRef[]) => void) => void;
};

export function useGrantPresets() {
  const [stored, save] = usePreference<string[]>('grant-presets', []);
  return {
    presets: stored.flatMap(readPreset),
    add: (name: string, items: GrantItemRef[]) => save([...stored, JSON.stringify({ name, items: items.map(copyItem) })]),
    remove: (name: string) => save(stored.flatMap(readPreset).filter(p => p.name !== name).map(p => JSON.stringify(p))),
  };
}

type Library = ReturnType<typeof useGrantPresets>;

export function SavedPresets({ library, queue, granting, update }: Pick<SelectionProps, 'queue' | 'granting' | 'update'> & { library: Library }) {
  const { presets } = library;
  if (!presets.length) return null;
  return <details className="text-sm">
      <summary className="font-medium">Saved presets ({presets.length})</summary>
      {presets.map(p => <div key={p.name} className="flex items-center justify-between gap-2">
        <button type="button" disabled={granting || !!queue.length} className="min-h-11 text-left text-th-accent wrap-anywhere disabled:text-th-text-m"
          onClick={() => update(p.items)}>{p.name} · {p.items.length}</button>
        <button type="button" className="dune-button-muted size-11 shrink-0 p-0" aria-label={'Delete ' + p.name}
          onClick={() => library.remove(p.name)}><Trash2 className="size-4" /></button>
      </div>)}
      {!!queue.length && <p className="text-th-text-m">Clear the selection to load another preset.</p>}
    </details>;
}

export function GrantSelection({ queue, update, granting, recipient, review, library }: SelectionProps & { library: Library }) {
  const [editing, edit] = useState(false);
  const [name, rename] = useState('');
  const [saved, setSaved] = useState('');
  const { presets } = library;
  const valid = queue.length > 0 && queue.every(i => Number.isInteger(i.quantity) && i.quantity > 0 && i.quantity <= 10000);
  const taken = presets.some(p => p.name.toLowerCase() === name.trim().toLowerCase());
  return <section aria-label="Item selection" className="sticky bottom-2 z-10 flex items-center gap-2 rounded-xl border border-th-border bg-th-bg p-2 text-sm">
    <button type="button" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-1 text-left"
      aria-label="Edit selection" aria-haspopup="dialog" disabled={granting} onClick={() => { setSaved(''); edit(true); }}>
      <Pencil aria-hidden className="size-4 text-th-accent" />
      <span className="min-w-0" aria-live="polite">
        <span className="block truncate font-semibold">{recipient}</span>
        <span className="block text-xs text-th-text-s">{valid ? queue.length + ' selected' : 'Fix quantity'}</span>
      </span>
    </button>
    <button type="button" disabled={granting || !valid} className="dune-button shrink-0 px-3"
      aria-label="Review selection" onClick={() => review(queue, update)}>Review</button>
    {editing && <Modal labelledBy="edit-selection" onCancel={() => edit(false)}>
      <div className="w-[min(27rem,calc(100vw-2rem))] space-y-3 p-panel wrap-anywhere">
        <div className="flex items-center justify-between gap-2">
          <h2 id="edit-selection" className="text-lg font-semibold">Items for {recipient}</h2>
          <button type="button" className="dune-button-muted size-11 shrink-0 p-0" aria-label="Close selection" onClick={() => edit(false)}>
            <X className="size-4" />
          </button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold" aria-live="polite">Selected ({queue.length})</h3>
          <button type="button" className="min-h-11 text-th-accent" disabled={granting} onClick={() => update([])}>Clear all</button>
        </div>
        <div className="max-h-52 overflow-y-auto">
          {queue.map((item, i) => {
            const name = grantItemName(item.templateId);
            return <div key={item.templateId} className="flex items-center gap-2 py-1 wrap-anywhere">
            <input type="number" min={1} max={10000} aria-label={'Selected quantity for ' + item.templateId}
              className="dune-input w-20 px-2" disabled={granting || !!item.requestId} value={item.quantity || ''}
              onChange={event => update(list => list.map((row, index) => index === i ? { ...row, quantity: Number(event.target.value) } : row))} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{name}</span>
              <span className="block text-xs text-th-text-m">{item.templateId}</span>
            </span>
            <button type="button" className="dune-button-muted size-11 p-0" disabled={granting} aria-label={'Remove ' + name}
              onClick={() => update(list => list.filter((_, j) => i !== j))}><X className="size-4" /></button>
          </div>;
          })}
        </div>
        {!valid && <p role="alert">Use whole quantities from 1 to 10,000.</p>}
        <details>
          <summary className="text-th-accent">Save as preset</summary>
          <form className="flex flex-wrap gap-2 pb-3" onSubmit={event => {
            event.preventDefault();
            if (!valid || !name.trim() || taken || granting) return;
            library.add(name.trim(), queue);
            setSaved(name.trim());
            rename('');
          }}>
            <input className="dune-input min-w-0 flex-1 basis-36" aria-label="Preset name" placeholder="Preset name" maxLength={48} value={name} onChange={e => { setSaved(''); rename(e.target.value); }} />
            <button className="dune-button-muted gap-2" disabled={!name.trim() || taken || !valid || granting}><Bookmark className="size-4" />Save preset</button>
            {saved && <p role="status" className="w-full">Saved “{saved}”.</p>}
            {taken && <p role="status">Choose another name.</p>}
            <p className="w-full text-xs text-th-text-m">Saved on this device without recipient details.</p>
          </form>
        </details>
        <button type="button" className="dune-button w-full" onClick={() => edit(false)}>Done</button>
      </div>
    </Modal>}
  </section>;
}
