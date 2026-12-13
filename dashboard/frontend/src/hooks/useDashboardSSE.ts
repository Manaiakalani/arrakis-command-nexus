'use client';

import { useCallback, useEffect, useRef } from 'react';

import { useSWRConfig } from 'swr';
import { clearLive, markLive, validFleet, validReadings } from './liveReadings';
import { useSSE } from './useSSE';

import type { DashboardOverview, SystemMetrics } from '@/lib/types';

const SSE_EVENT_TYPES = [
  'connected',
  'status-update',
  'map-update',
  'metrics-update',
  'player-update',
] as const;

type SSEEventType = (typeof SSE_EVENT_TYPES)[number];

interface UseDashboardSSEOptions {
  /** Whether SSE should be active */
  enabled?: boolean;
  /** Called with a partial DashboardOverview to merge into state */
  onUpdate: (patch: Partial<DashboardOverview>) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Connects to the SSE proxy route (/api/events/stream) which injects
 * the admin token server-side. No client-side token needed.
 * Falls back silently — the parent component keeps SWR polling as baseline.
 */
export function useDashboardSSE(options: UseDashboardSSEOptions) {
  const { enabled = true, onUpdate } = options;
  const { mutate, cache } = useSWRConfig();
  const onUpdateRef = useRef(onUpdate);
  useEffect(() => {
    onUpdateRef.current = onUpdate;
  });

  const handleEvent = useCallback(
    (event: { type: string; data: unknown }) => {
      const update = onUpdateRef.current;
      const eventType = event.type as SSEEventType;
      const data = event.data;

      switch (eventType) {
        case 'status-update':
          if (isRecord(data)) {
            update({ status: data as unknown as DashboardOverview['status'] });
          }
          break;
        case 'map-update':
          if (validFleet(data)) {
            update({ maps: data });
            markLive('api/maps');
            void mutate('api/maps', data, { revalidate: false });
          }
          break;
        case 'metrics-update':
          if (validReadings(data)) {
            update({ metrics: data as SystemMetrics });
            if (!cache.get('api/system/metrics')?.data) break;
            markLive('api/system/metrics');
            // The stream omits uptime. Preserve the REST value without inventing one.
            void mutate('api/system/metrics', (previous?: SystemMetrics) =>
              previous ? { ...previous, ...data } : undefined, { revalidate: false });
          }
          break;
        case 'player-update':
          if (isRecord(data) && typeof data.playersOnline === 'number' && Number.isSafeInteger(data.playersOnline) && data.playersOnline >= 0) {
            // A count change is a hint, never a replacement for account records.
            void mutate('api/players');
            void mutate('api/players/positions');
            update({
              status: { playersOnline: data.playersOnline } as unknown as DashboardOverview['status'],
            });
          }
          break;
        case 'connected':
          break;
        default:
          break;
      }
    },
    [mutate, cache],
  );

  // Use the Next.js SSE proxy route — token is injected server-side
  const { status, retryCount } = useSSE('/api/events/stream', {
    enabled,
    eventTypes: [...SSE_EVENT_TYPES],
    onEvent: handleEvent,
  });

  useEffect(() => {
    if (status === 'error') {
      clearLive();
      void mutate('api/maps');
      void mutate('api/system/metrics');
    }
    return clearLive;
  }, [status, mutate]);

  return { sseStatus: status, sseRetryCount: retryCount };
}