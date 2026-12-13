'use client';

import { useEffect, useState } from 'react';

// Keep bounded numeric samples only. URLs, account identifiers, request bodies,
// DOM targets and event contents never enter the report or leave this browser.
const samples = { api: [] as number[], input: [] as number[] };
let paint = 0;
let largest = 0;
let shift = 0;
let windowStart = -Infinity;
let lastShift = -Infinity;
let windowScore = 0;
function record(series: number[], ms: number) {
  series.push(ms);
  if (series.length > 200) series.shift();
}

export function BrowserPerformance() {
  useEffect(() => {
    if (typeof PerformanceObserver === 'undefined') return;
    const observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        switch (entry.entryType) {
          case 'resource': {
            const url = new URL(entry.name, location.href);
            if (url.origin === location.origin && url.pathname.startsWith('/api/v1/')) record(samples.api, entry.duration);
            break;
          }
          case 'event':
            if ((entry as PerformanceEventTiming).interactionId) record(samples.input, entry.duration);
            break;
          case 'paint':
            if (entry.name === 'first-contentful-paint') paint = entry.startTime;
            break;
          case 'largest-contentful-paint':
            largest = entry.startTime;
            break;
          case 'layout-shift': {
            const movement = entry as PerformanceEntry & { hadRecentInput: boolean; value: number };
            if (movement.hadRecentInput) break;
            if (entry.startTime - lastShift >= 1000 || entry.startTime - windowStart >= 5000) {
              windowScore = 0;
              windowStart = entry.startTime;
            }
            lastShift = entry.startTime;
            windowScore += movement.value;
            shift = Math.max(shift, windowScore);
          }
        }
      }
    });
    for (const type of ['resource', 'event', 'paint', 'largest-contentful-paint', 'layout-shift']) {
      if (PerformanceObserver.supportedEntryTypes.includes(type)) {
        observer.observe({ type, buffered: true, ...(type === 'event' && { durationThreshold: 16 }) });
      }
    }
    return () => observer.disconnect();
  }, []);
  return null;
}

function percentile(values: number[], rank: number) {
  if (!values.length) return '—';
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.ceil(rank * sorted.length) - 1]) + ' ms';
}

function snapshot() {
  return [
    ['API median', percentile(samples.api, 0.5)],
    ['API p95', percentile(samples.api, 0.95)],
    ['Input event p95', percentile(samples.input, 0.95)],
    ['First contentful paint', paint ? Math.round(paint) + ' ms' : '—'],
    ['Largest contentful paint', largest ? Math.round(largest) + ' ms' : '—'],
    ['Layout shift (CLS)', typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes.includes('layout-shift') ? shift.toFixed(3) : '—'],
  ];
}

export function PerformancePanel() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<string[][]>([]);
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setRows(snapshot()), 3000);
    return () => clearInterval(timer);
  }, [open]);
  return <details className="glass-panel px-panel py-2" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (event.currentTarget.open) setRows(snapshot());
  }}>
    <summary className="font-semibold">Browser performance</summary>
    <dl className="grid grid-cols-2 gap-4 py-4 sm:grid-cols-3">
      {rows.map(([label, value]) => <div key={label}>
        <dt className="text-sm text-th-text-s">{label}</dt>
        <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <p className="pb-3 text-sm text-th-text-m">
      This tab since page load. Last {samples.api.length} API requests and {samples.input.length} input events
      lasting at least 16 ms. The 95th percentile shows the slower end of each sample.
      A dash means no measurement is available. Reload to reset.
    </p>
  </details>;
}
