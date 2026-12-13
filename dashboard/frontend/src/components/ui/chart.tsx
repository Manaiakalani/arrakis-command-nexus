'use client';

// Adapted from shadcn/ui's New York chart primitives. See LICENSE.md.
import { createContext, useContext, type ComponentProps, type CSSProperties } from 'react';
import { ResponsiveContainer, Tooltip, type TooltipValueType, type TooltipContentProps } from 'recharts';
import { cn } from '@/lib/utils';

export type ChartConfig = Record<string, { label: string; color: string; format?: (n: number) => string }>;
const ChartContext = createContext<ChartConfig>({});

export function ChartContainer({
  config,
  className,
  children,
  ...props
}: Omit<ComponentProps<'div'>, 'children'> & {
  config: ChartConfig;
  children: ComponentProps<typeof ResponsiveContainer>['children'];
}) {
  const colors = Object.fromEntries(Object.entries(config).map(([key, s]) => ['--color-' + key, s.color]));
  return (
    <ChartContext.Provider value={config}>
      <div
        data-slot="chart"
        className={cn('min-w-0 w-full text-xs [&_.recharts-cartesian-axis-tick-value]:fill-th-text-m', className)}
        style={colors as CSSProperties}
        {...props}
      >
        <ResponsiveContainer initialDimension={{ width: 320, height: 200 }}>{children}</ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

export const ChartTooltip = Tooltip;

export function ChartTooltipContent({
  active,
  payload,
  label,
}: TooltipContentProps<TooltipValueType, string | number>) {
  const config = useContext(ChartContext);
  if (!active || !payload.length) return null;
  const point = payload[0].payload;
  const stamp = point.timestamp ?? (point.at != null ? point.at * 1000 : undefined);
  return (
    <div className="max-w-56 space-y-1.5 rounded-lg border border-th-border bg-th-surface px-3 py-2 text-xs text-th-text shadow-lg">
      <p className="font-medium">{stamp ? new Date(stamp).toLocaleString() : label}</p>
      {payload.map((item) => {
        const key = String(item.dataKey);
        const series = config[point.status] ?? config[key];
        return (
          <div key={key} className="flex items-center gap-2">
            <span className="size-2 rounded-sm" style={{ background: series?.color ?? item.color }} />
            <span className="text-th-text-s">{series?.label ?? item.name}</span>
            <strong className="ml-auto tabular-nums">{series?.format?.(Number(item.value)) ?? item.value}</strong>
          </div>
        );
      })}
    </div>
  );
}
