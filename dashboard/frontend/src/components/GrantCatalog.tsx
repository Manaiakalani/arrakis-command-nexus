'use client';

import { Boxes, Coins, Heart, Package } from 'lucide-react';

import { GRANT_GROUPS, type GrantEntry, type GrantGroup } from '@/lib/grant-catalog';

interface GrantCatalogProps {
  category: string;
  granting: boolean;
  onGrantItem: (templateId: string, quantity: number) => void;
  onGrantBatch: (items: { templateId: string; quantity: number }[]) => void;
  onGrantSolari: (amount: number) => void;
  onSetHealth: (hp: number) => void;
}

function EntryButton({
  entry,
  granting,
  onGrantItem,
  onGrantBatch,
  onGrantSolari,
  onSetHealth,
}: {
  entry: GrantEntry;
  granting: boolean;
  onGrantItem: GrantCatalogProps['onGrantItem'];
  onGrantBatch: GrantCatalogProps['onGrantBatch'];
  onGrantSolari: GrantCatalogProps['onGrantSolari'];
  onSetHealth: GrantCatalogProps['onSetHealth'];
}) {
  const Icon = entry.kind === 'solari' ? Coins : entry.kind === 'health' ? Heart : entry.kind === 'batch' ? Boxes : Package;
  const onClick = () => {
    if (entry.kind === 'item') onGrantItem(entry.templateId, entry.quantity);
    else if (entry.kind === 'batch') onGrantBatch(entry.items);
    else if (entry.kind === 'solari') onGrantSolari(entry.amount);
    else onSetHealth(entry.hp);
  };
  return (
    <button
      type="button"
      className="dune-button-muted min-w-0 justify-start gap-2 whitespace-normal text-left text-sm"
      disabled={granting}
      onClick={() => void onClick()}
    >
      <Icon className="size-4 shrink-0 text-th-accent" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{entry.label}</span>
    </button>
  );
}

function GroupBlock({
  group,
  granting,
  onGrantItem,
  onGrantBatch,
  onGrantSolari,
  onSetHealth,
}: {
  group: GrantGroup;
  granting: boolean;
  onGrantItem: GrantCatalogProps['onGrantItem'];
  onGrantBatch: GrantCatalogProps['onGrantBatch'];
  onGrantSolari: GrantCatalogProps['onGrantSolari'];
  onSetHealth: GrantCatalogProps['onSetHealth'];
}) {
  return (
    <section className="min-w-0 border-t border-th-border-m pt-4">
      <h3 className="text-sm font-semibold text-th-text">{group.title}</h3>
      {group.description && <p className="mt-1 text-sm text-th-text-m">{group.description}</p>}
      <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2">
      {group.entries.map((entry, index) => (
        <EntryButton
          key={`${group.title}-${index}-${entry.label}`}
          entry={entry}
          granting={granting}
          onGrantItem={onGrantItem}
          onGrantBatch={onGrantBatch}
          onGrantSolari={onGrantSolari}
          onSetHealth={onSetHealth}
        />
      ))}
      </div>
    </section>
  );
}

export function GrantCatalog({ category, ...actions }: GrantCatalogProps) {
  return (
    <div id="grant-presets" className="mt-5 space-y-5">
      {GRANT_GROUPS.filter(group => group.catId === category).map(group => (
        <GroupBlock key={group.title} group={group} {...actions} />
      ))}
    </div>
  );
}
