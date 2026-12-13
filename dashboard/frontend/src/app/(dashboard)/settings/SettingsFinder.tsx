'use client';

import { Search } from 'lucide-react';
import { useState } from 'react';

type Match = { id: string; label: string; view: string };

export function SettingsFinder({ open }: { open: (section: string) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Match[]>([]);

  function search(text: string) {
    setQuery(text);
    const words = text.toLowerCase().trim().split(/\s+/);
    // Only index field labels. Values can contain passwords or integration tokens.
    setResults(Array.from(document.querySelectorAll<HTMLLabelElement>('[data-settings-view] label[for]')).flatMap(label => {
      const view = label.closest<HTMLElement>('[data-settings-view]')?.dataset.settingsView;
      const title = label.textContent?.trim();
      const terms = [view, title, label.htmlFor].join(' ').toLowerCase();
      return view && title && label.control && words.every(word => terms.includes(word))
        ? [{ id: label.htmlFor, label: title, view }] : [];
    }));
  }

  function go(result: Match) {
    open(result.view);
    setQuery('');
    requestAnimationFrame(() => {
      const field = document.getElementById(result.id);
      field?.scrollIntoView({ block: 'center', behavior: 'instant' });
      field?.focus({ preventScroll: true });
    });
  }

  return <div className="relative">
    <Search aria-hidden className="pointer-events-none absolute left-3 top-3.5 size-4 text-th-text-m" />
    <input type="search" aria-label="Find a dashboard setting" placeholder="Find a setting…" value={query}
      className="dune-input pl-10" onChange={e => search(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Escape') setQuery('');
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && results.length) go(results[0]);
      }} />
    {query.trim() && <div className="mt-2 max-h-60 overflow-y-auto rounded-xl border border-th-border bg-th-surface p-1 text-sm">
      <p role="status" className={results.length ? 'sr-only' : 'p-3'}>
        {results.length ? results.length + ' settings found' : 'No settings found. Try a field name such as timezone.'}
      </p>
      {results.map(result => <button type="button" key={result.id} onClick={() => go(result)}
        className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-4 rounded-lg px-3 py-2 text-left hover:bg-th-surface-s">
        <span>{result.label}</span><span className="text-xs text-th-text-m">{result.view}</span>
      </button>)}
    </div>}
  </div>;
}
