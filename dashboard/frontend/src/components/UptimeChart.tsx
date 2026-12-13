'use client';

import { memo, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from 'recharts';

import { ApiError } from '@/components/ApiError';
import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from './ui/chart';
import { CHART_GRID_STROKE, CHART_AXIS_STROKE } from '@/lib/utils';

const ranges = ['1h', '6h', '24h', '7d', '30d'];
const statusMeta = {
  up: { color: 'rgb(var(--th-accent-success))', label: 'Up', format: formatDuration },
  degraded: { color: 'rgb(var(--th-accent))', label: 'Degraded', format: formatDuration },
  down: { color: 'rgb(var(--th-accent-danger))', label: 'Down', format: formatDuration },
};

function formatDuration(totalSeconds: number) {
  const seconds = Math.max(Math.floor(totalSeconds), 0);
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m`;
  }
  return `${seconds}s`;
}

function formatTick(timestamp: string, range: string) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return timestamp;
  }

  if (range === '7d' || range === '30d') {
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const UptimeChart = memo(function UptimeChart() {
  const [range, setRange] = useState('24h');

  const uptime = useApiSWR(`api/system/uptime/${range}`, () => apiClient.getUptimeData(range), {
    refreshInterval: 30000,
  });

  const chartData = useMemo(
    () =>
      (uptime.data?.events ?? []).map((event) => ({
        ...event,
        label: formatTick(event.timestamp, range),
        fill: statusMeta[event.status].color,
      })),
    [range, uptime.data?.events],
  );

  const incidents = useMemo(
    () => [...(uptime.data?.events ?? [])].filter((event) => event.status !== 'up').reverse(),
    [uptime.data?.events],
  );

  return (
    <div className="glass-panel p-panel">
      <ApiError title="Couldn’t refresh availability" error={uptime.error} onRetry={uptime.refetch} />
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h3 className="text-xl font-semibold text-th-text tabular-nums" aria-live="polite">
            {uptime.data?.events.length
              ? `${uptime.data.availabilityPercent.toFixed(1)}% available`
              : uptime.error
                ? 'Availability unknown'
                : uptime.data
                  ? 'No availability readings'
                  : 'Checking availability…'}
          </h3>
          <p className="mt-1 text-sm text-th-text-m">Time the server was healthy in the last {range}.</p>
          {!!uptime.data?.events.length && (
            <p className="mt-2 text-sm">
              <span className="text-emerald-700 dark:text-emerald-300">
                {formatDuration(uptime.data?.totalUpSeconds ?? 0)} available
              </span>
              <span className="text-th-text-m"> • </span>
              <span className="text-red-700 dark:text-red-300">
                {formatDuration(uptime.data?.totalDownSeconds ?? 0)} impacted
              </span>
            </p>
          )}
        </div>
        <div role="group" aria-label="Availability range" className="grid grid-cols-5 gap-2 lg:min-w-64">
          {ranges.map((option) => (
            <button
              key={option}
              aria-pressed={range === option}
              type="button"
              onClick={() => setRange(option)}
              className={
                range === option
                  ? 'dune-button min-w-11 px-1 py-2 text-xs'
                  : 'dune-button-muted min-w-11 px-1 py-2 text-xs'
              }
            >
              {option}
            </button>
          ))}
        </div>
      </div>

      {!!uptime.data?.events.length && (
        <>
          <h4 className="mt-5 text-sm font-medium">Duration of each status period</h4>
          <ChartContainer className="mt-3 h-44" config={statusMeta}>
            <BarChart data={chartData} accessibilityLayer maxBarSize={48}>
              <CartesianGrid stroke={CHART_GRID_STROKE} vertical={false} />
              <XAxis
                dataKey="label"
                stroke={CHART_AXIS_STROKE}
                tickLine={false}
                axisLine={false}
                minTickGap={20}
                tickMargin={8}
              />
              <YAxis
                tickFormatter={formatDuration}
                stroke={CHART_AXIS_STROKE}
                tickLine={false}
                axisLine={false}
                width="auto"
                allowDecimals={false}
              />
              <ChartTooltip cursor={{ fill: 'var(--chart-grid)' }} content={ChartTooltipContent} />
              <Bar dataKey="durationSeconds" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {chartData.map((entry) => (
                  <Cell key={`${entry.timestamp}-${entry.status}`} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>

          <div className="mt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h4 className="text-base font-semibold text-th-text">Recent incidents ({incidents.length})</h4>
              <div className="flex flex-wrap items-center gap-3 text-xs text-th-text-m">
                <span className="inline-flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-th-accent-success" />
                  Up
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-th-accent" />
                  Degraded
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-th-accent-danger" />
                  Down
                </span>
              </div>
            </div>
            <div className="mt-4 space-y-3">
              {incidents.length > 0 ? (
                incidents.slice(0, 6).map((event) => (
                  <div
                    key={`${event.timestamp}-${event.status}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-th-border-m/80 bg-th-surface-s/50 px-4 py-3 text-sm"
                  >
                    <div>
                      <p className="font-medium text-th-text">{statusMeta[event.status].label} event</p>
                      <p className="mt-1 text-th-text-m">{new Date(event.timestamp).toLocaleString()}</p>
                    </div>
                    <span className="rounded-full border border-th-border/40 dark:border-white/10 px-3 py-1 text-xs tracking-wide text-th-text-s">
                      {formatDuration(event.durationSeconds)}
                    </span>
                  </div>
                ))
              ) : (
                <div className="rounded-2xl border border-th-border-m/80 bg-th-surface-s/50 px-4 py-6 text-sm text-th-text-m">
                  No downtime or degraded events recorded in this window.
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
});
