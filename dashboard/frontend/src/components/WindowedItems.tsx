'use client';

import { useState, type ReactNode } from 'react';
import { List, useDynamicRowHeight, type RowComponentProps } from 'react-window';

interface RowData { render: (index: number) => ReactNode }

function Row({ index, render, style, ariaAttributes }: RowComponentProps<RowData>) {
  return <div {...ariaAttributes} style={style} className="px-1 pb-2 wrap-anywhere">{render(index)}</div>;
}

// Keep ordinary lists in normal document flow. A paged alternative lets keyboard
// and screen reader users reach every item without relying on scroll position.
export function WindowedItems<T>({ items, render, label, className }: {
  items: T[];
  render: (item: T, index: number) => ReactNode;
  label: string;
  className: string;
}) {
  if (items.length <= 60) return <div className={className}>{items.map(render)}</div>;
  return <LargeList label={label} count={items.length} render={index => render(items[index], index)} />;
}

function LargeList({ label, count, render }: RowData & { label: string; count: number }) {
  const [page, setPage] = useState<number | null>(null);
  const heights = useDynamicRowHeight({ defaultRowHeight: 68, key: label + count });
  const start = Math.min(page ?? 0, Math.floor((count - 1) / 25)) * 25;
  const end = Math.min(count, start + 25);
  return <section aria-label={label} className="min-w-0 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <span className="tabular-nums text-th-text-s">{page === null ? count + ' items' : `${start + 1}–${end} of ${count}`}</span>
      <button type="button" className="min-h-11 text-th-accent underline"
        onClick={() => setPage(page === null ? 0 : null)}>{page === null ? 'Use pages' : 'Use scrolling list'}</button>
    </div>
    {page === null ? <List aria-label={label} rowCount={count} rowComponent={Row}
      rowHeight={heights} rowProps={{ render }} overscanCount={4}
      style={{ height: 'min(52dvh, 32rem)', width: '100%' }} /> :
      <>
        <div className="flex gap-2">
          <button type="button" className="dune-button-muted" disabled={!start} onClick={() => setPage(start / 25 - 1)}>Previous</button>
          <button type="button" className="dune-button-muted" disabled={end === count} onClick={() => setPage(end / 25)}>Next</button>
        </div>
        <div className="mt-2 grid gap-2">{Array.from({ length: end - start }, (_, i) => render(start + i))}</div>
      </>}
  </section>;
}
