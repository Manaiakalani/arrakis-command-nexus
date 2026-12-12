'use client';

import { memo } from 'react';

import type { MetricsPoint } from '@/lib/types';

interface NetworkSparklineProps {
  history: MetricsPoint[];
  height?: number;
}

// Use one scale for both directions. A simple sparkline needs no chart runtime.
export const NetworkSparkline = memo(function NetworkSparkline({ history, height = 64 }: NetworkSparklineProps) {
  const peak = history.reduce((max, point) =>
    Math.max(max, point.networkInMbps ?? 0, point.networkOutMbps ?? 0), 0) || 1;
  const points = (field: 'networkInMbps' | 'networkOutMbps') => history.map((item, index) => {
    const x = (index / (history.length - 1)) * 100;
    const y = 96 - (Math.max(0, item[field] ?? 0) / peak) * 90;
    return `${x},${y}`;
  }).join(' ');

  if (history.length < 2) return <p className="text-xs text-th-text-m">Waiting for more network readings…</p>;

  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" width="100%" height={height}
      role="img" aria-label="Network traffic over time. Solid line for inbound, dashed for outbound."
      fill="none" strokeWidth="2" strokeLinejoin="round">
      <polyline points={points('networkInMbps')} className="stroke-th-accent" vectorEffect="non-scaling-stroke" />
      <polyline points={points('networkOutMbps')} className="stroke-th-text-m" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
    </svg>
  );
});
