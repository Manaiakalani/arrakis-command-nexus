import type { ReactNode } from 'react';

export function PageTitle({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-th-text">{title}</h2>
        {hint && <p className="mt-1 max-w-2xl text-sm leading-6 text-th-text-m">{hint}</p>}
      </div>
      {children}
    </header>
  );
}

export function Readings({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="glass-panel grid grid-cols-2 gap-4 p-4 sm:gap-5 sm:p-5 lg:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-sm text-th-text-m">{label}</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-th-text [overflow-wrap:anywhere]">{value ?? '—'}</dd>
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
    <div role="group" aria-label="Page sections" className="flex flex-wrap gap-1 rounded-xl border border-th-border-m bg-th-surface p-1">
      {options.map(option => (
        <button type="button" key={option} aria-pressed={value === option} onClick={() => onChange(option)}
          className="dune-focus min-h-11 flex-auto rounded-lg px-3 sm:flex-none text-sm font-medium text-th-text-m hover:bg-th-surface-s hover:text-th-text aria-pressed:bg-th-accent/15 aria-pressed:text-th-accent aria-pressed:font-semibold">
          {option}
        </button>
      ))}
    </div>
  );
}
