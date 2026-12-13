import type { ReactNode } from 'react';

export function PageTitle({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 wrap-anywhere">
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-th-text">{title}</h2>
        {hint && <p className="mt-1 max-w-2xl text-sm leading-6 text-th-text-m">{hint}</p>}
      </div>
      {children}
    </header>
  );
}

export function Readings({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="glass-panel grid grid-cols-2 gap-x-4 gap-y-4 p-panel sm:gap-5 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
      {items.map(([label, value]) => (
        <div key={label} className="row-span-2 grid min-w-0 grid-rows-subgrid gap-y-1">
          <dt className="text-sm text-th-text-m">{label}</dt>
          <dd className="text-lg leading-snug font-semibold tabular-nums sm:text-xl text-th-text [overflow-wrap:anywhere]">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ViewPicker({ options, value, onChange }: {
  options: string[];
  value: string;
  onChange: (next: string) => void;
}) {
  return (
    <div role="group" aria-label="Page sections" className="grid grid-cols-2 gap-1 rounded-xl border border-th-border-m bg-th-surface p-1 sm:flex sm:flex-wrap">
      {options.map(option => (
        <button type="button" key={option} aria-pressed={value === option} onClick={() => onChange(option)}
          className="dune-focus min-h-11 min-w-0 rounded-lg px-2 py-2 leading-snug text-balance last:odd:col-span-2 sm:px-3 text-sm font-medium text-th-text-m hover:bg-th-surface-s hover:text-th-text aria-pressed:bg-th-accent/15 aria-pressed:text-th-accent aria-pressed:font-semibold">
          {option}
        </button>
      ))}
    </div>
  );
}
