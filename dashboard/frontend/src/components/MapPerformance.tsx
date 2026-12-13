import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';
import { ApiError } from './ApiError';
import { Readings } from './Workspace';

const labels = { cleanup: 'Memory cleanup', missed: 'Unanswered ping warning', overflow: 'Queue overflow', timeouts: 'Inter-map timeout', joins: 'Player joined' };
type Sample = {
  at: number; hz: number | null; wait: number; p95: number | null; peak: number | null;
  temp: number | null; throttle: number | null; udp: number;
  events: [string, keyof typeof labels, number][];
};
type History = { samples: Sample[]; stale: boolean };
const format = (n: number | null, unit: string) => n == null ? '—' : n + unit;
const time = (at: number) => new Date(at * 1000).toLocaleTimeString();

export function MapPerformance() {
  const url = '/system/map-performance';
  const {data, loading, error, refetch} = useApiSWR('api'+url, () => apiClient.get<History>(url), {refreshInterval: 10000});
  const rows = data?.samples ?? [];
  const last = rows.at(-1);
  if (loading) return <p role="status">Reading map activity…</p>;
  if (error) return <ApiError error={error} onRetry={refetch} title="Map readings unavailable" />;
  if (!last) return <p className="glass-panel p-panel">Waiting for readings. Check that the host map sampler is running.</p>;
  const events = rows.filter(r => r.events.length || r.udp || r.throttle || (r.peak ?? 0) >= 100).reverse();
  const max = Math.max(50, ...rows.map(r => r.peak ?? 0));
  return <div className="space-y-section">
    <section className="glass-panel space-y-4 p-panel">
      <h2 className="text-lg font-semibold">Hagga Basin · {data?.stale ? 'Last known readings' : 'Local packet timing'}</h2>
      {data?.stale && <p role="status">Updates stopped. Check the host sampler.</p>}
      <Readings items={[
        ['Map send bursts', format(last.hz, '/s')], ['95th percentile gap', format(last.p95, ' ms')],
        ['Longest gap', format(last.peak, ' ms')], ['Game thread CPU wait', format(last.wait, ' ms/s')],
        ['CPU package', format(last.temp, ' °C')], ['Throttle events', format(last.throttle, '')],
        ['Host UDP errors', String(last.udp)],
      ]} />
      <p className="text-sm text-th-text-m">Latest interval ending {time(last.at)}. Gaps between outgoing bursts approximate server cadence. Player ping and engine frame times are unavailable.</p>
      <h3 className="font-semibold">Longest packet gap per sample</h3>
      <div className="flex h-28 items-end gap-px border-b border-th-border" role="img" aria-label={`Maximum gap across ${rows.length} samples: ${Math.max(...rows.map(r => r.peak ?? 0))} milliseconds`}>
        {rows.map(r => <div key={r.at} className="flex-1 bg-th-accent" title={time(r.at)+' · '+format(r.peak,' ms')} style={{height: (r.peak ?? 0)*100/max+'%'}} />)}
      </div>
      <p className="text-sm text-th-text-m">{time(rows[0].at)} – {time(last.at)} · {rows.length} samples · Scale 0–{max} ms</p>
    </section>
    <section className="glass-panel space-y-3 p-panel">
      <h2 className="text-lg font-semibold">All maps · Recent events</h2>
      <p className="text-sm text-th-text-m">Newest first. Includes gaps of 100 ms or more. Gap readings are for Hagga Basin only.</p>
      {!events.length && <p>No events recorded in this window.</p>}
      <ol className="max-h-96 overflow-auto">
        {events.map(r => <li key={r.at} className="flex flex-wrap gap-x-4 gap-y-1 border-t border-th-border py-3 text-sm">
          <time className="tabular-nums">{time(r.at)}</time>
          <span className="min-w-36 flex-1">{[...r.events.map(([map,key,count]) => map.replaceAll('_',' ')+' · '+labels[key]+' × '+count),
            r.udp ? 'UDP errors × '+r.udp : '', r.throttle ? 'Throttles × '+r.throttle : '', (r.peak ?? 0)>=100 ? 'Long gap' : ''].filter(Boolean).join(' / ')}</span>
          <span>{format(r.peak,' ms')}</span>
        </li>)}
      </ol>
    </section>
  </div>;
}
