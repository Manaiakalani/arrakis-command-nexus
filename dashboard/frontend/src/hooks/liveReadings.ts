import type { MapStatus, SystemMetrics } from '@/lib/types';

// Only these SSE payloads contain the readings fetched by the corresponding REST views.
const received = new Map<string, number>();

export function markLive(key: string) {
  received.set(key, Date.now());
}

export function clearLive() {
  received.clear();
}

export function pollingInterval(key: string, normal: number) {
  const last = received.get(key);
  return last && Date.now() - last < 22_000 ? Math.max(normal, 30_000) : normal;
}

export function validFleet(value: unknown): value is MapStatus[] {
  return Array.isArray(value) && value.every(m => m && typeof m.name === 'string' &&
    ['running', 'stopped', 'completed', 'error', 'starting', 'stopping'].includes(m.status) &&
    [m.players, m.memoryUsedMb, m.memoryLimitMb].every(Number.isFinite));
}

export function validReadings(value: unknown): value is Omit<SystemMetrics, 'uptimeSeconds'> {
  return !!value && typeof value === 'object' && [
    'cpuPercent', 'memoryPercent', 'memoryUsedGb', 'memoryTotalGb', 'diskPercent',
    'diskUsedGb', 'diskTotalGb', 'networkInMbps', 'networkOutMbps',
  ].every(key => Number.isFinite((value as Record<string, unknown>)[key]));
}
