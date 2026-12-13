'use client';

import { memo, useId, useMemo } from 'react';
import { Area, ComposedChart, CartesianGrid, Line, XAxis, YAxis } from 'recharts';

import { ChartContainer, ChartTooltip, ChartTooltipContent } from './ui/chart';
import { CHART_GRID_STROKE, CHART_AXIS_STROKE } from '@/lib/utils';
import type { MetricsPoint } from '@/lib/types';

interface MetricsChartProps {
  title: string;
  description?: string;
  history: MetricsPoint[];
  selectedRange: string;
  series: ReadonlyArray<{ key: keyof MetricsPoint; label: string; color: string; unit?: string }>;
  chartType?: 'line' | 'area';
  yDomain?: [number, number];
}

function formatMetricValue(value: number, unit?: string) {
  if (!Number.isFinite(value)) {
    return '—';
  }

  const absoluteValue = Math.abs(value);
  const decimals = unit === '%' ? 1 : absoluteValue >= 100 ? 0 : absoluteValue >= 10 ? 1 : 2;
  return `${value.toFixed(decimals)}${unit ? ` ${unit}` : ''}`;
}

function formatTickLabel(timestamp: string, range: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return timestamp;
  }

  if (range === '7d' || range === '30d') {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  if (range === '24h') {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const MetricsChart = memo(function MetricsChart({
  title,
  description,
  history,
  selectedRange,
  series,
  chartType = 'area',
  yDomain,
}: MetricsChartProps) {
  const gradientPrefix = useId().replace(/:/g, '');
  const data = useMemo(
    () =>
      history.map((point) => ({
        ...point,
        time: formatTickLabel(point.timestamp, selectedRange),
      })),
    [history, selectedRange],
  );
  const primaryUnit = series[0]?.unit;
  const config = Object.fromEntries(
    series.map((s) => [s.key, { ...s, format: (n: number) => formatMetricValue(n, s.unit) }]),
  );

  return (
    <div
      className="glass-panel p-panel"
      role="group"
      aria-label={`${title} chart: ${series.map((s) => s.label).join(', ')}`}
    >
      <div className="mb-4">
        <h3 className="text-lg font-semibold text-th-text">{title}</h3>
        {description ? <p className="mt-1 text-sm text-th-text-m">{description}</p> : null}
      </div>
      {data.length ? (
        <ChartContainer className="h-52 sm:h-60" config={config}>
          <ComposedChart data={data} accessibilityLayer margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs>
              {series.map((s) => (
                <linearGradient key={s.key} id={gradientPrefix + s.key} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={s.color} stopOpacity={0.32} />
                  <stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
                </linearGradient>
              ))}
            </defs>
            <CartesianGrid vertical={false} stroke={CHART_GRID_STROKE} />
            <XAxis
              dataKey="time"
              stroke={CHART_AXIS_STROKE}
              tickLine={false}
              axisLine={false}
              minTickGap={24}
              tickMargin={8}
            />
            <YAxis
              width="auto"
              stroke={CHART_AXIS_STROKE}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value) => (primaryUnit === '%' ? value + '%' : String(value))}
              domain={yDomain}
            />
            <ChartTooltip content={ChartTooltipContent} />
            {series.map((s, index) => {
              const props = {
                dataKey: s.key,
                stroke: s.color,
                strokeWidth: 2,
                dot: data.length === 1,
                isAnimationActive: false,
              };
              return chartType === 'area' ? (
                <Area key={s.key} {...props} fill={`url(#${gradientPrefix + s.key})`} fillOpacity={1} />
              ) : (
                <Line key={s.key} {...props} strokeDasharray={index ? '5 3' : undefined} />
              );
            })}
          </ComposedChart>
        </ChartContainer>
      ) : (
        <p className="py-6 text-sm text-th-text-m">No readings for this period.</p>
      )}
      {data.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-th-text-s">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-2">
              <span className="size-2 rounded-full" style={{ background: s.color }} />
              {s.label}{' '}
              <strong className="tabular-nums text-th-text">
                {formatMetricValue(Number(data.at(-1)?.[s.key]), s.unit)}
              </strong>
            </span>
          ))}
        </div>
      )}
    </div>
  );
});
