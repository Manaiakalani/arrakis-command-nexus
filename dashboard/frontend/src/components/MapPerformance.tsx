import { FleetOperations, type Operations } from './FleetOperations';
import { useApiSWR } from '@/hooks/useApiSWR';
import { apiClient } from '@/lib/api';
import { ApiError } from './ApiError';
import { ChartContainer, ChartTooltip, ChartTooltipContent } from './ui/chart';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { Readings } from './Workspace';

const labels = {
  cleanup: 'Memory cleanup',
  missed: 'Unanswered ping warning',
  overflow: 'Queue overflow',
  timeouts: 'Inter-map timeout',
  joins: 'Player joined',
};
const mapNames: Record<string, string> = {
  survival_1: 'Hagga Basin',
  overmap: 'Overmap',
  deep_desert_1: 'Deep Desert',
  arrakeen: 'Arrakeen',
  harko_village: 'Harko Village',
  extra_38: 'Polar Cap',
  unresolved: 'Unresolved map',
};
type MapAlert = [string, 'ping' | 'slow' | 'stalled' | 'missing' | 'fatal', string, number];

function MapWarnings({ alerts }: { alerts: MapAlert[] }) {
  const critical = alerts.some(([, kind]) => kind !== 'ping' && kind !== 'slow');
  return (
    <section role={critical ? 'alert' : 'status'} className="glass-panel space-y-3 p-panel">
      <h2 className={`text-base font-semibold ${critical ? 'text-red-400' : 'text-amber-400'}`}>
        {critical ? 'Check map availability' : 'Map connection warnings'}
      </h2>
      <ul className="divide-y divide-th-border text-sm">
        {alerts.map(([name, kind, peer, value]) => (
          <li key={[name, kind, peer].join('-')} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
            <strong className="font-medium">
              {mapNames[name] ?? name}{peer && (peer === name ? ' (self)' : ' → ' + (mapNames[peer] ?? peer))}
            </strong>
            <span className="tabular-nums">
              {kind === 'fatal' && 'Fatal error logged'}
              {kind === 'missing' && 'No map listener · '}
              {kind === 'stalled' && 'No main thread CPU activity · '}
              {kind === 'ping' && 'Unanswered · '}
              {kind === 'slow' && `Reduced return traffic · ${value} bursts/s`}
              {kind !== 'fatal' && kind !== 'slow' && (value >= 60 ? Math.floor(value / 60) + 'm ' + (value % 60) + 's' : value + 's')}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-th-text-m">Check map readiness and logs before restarting. Ping warnings can persist while players are connected.</p>
    </section>
  );
}

type Sample = {
  alerts?: MapAlert[] | null;
  at: number;
  hz: number | null;
  wait: number;
  p95: number | null;
  peak: number | null;
  temp: number | null;
  throttle: number | null;
  udp: number;
  events: [string, keyof typeof labels, number][];
};
type History = { samples: Sample[]; stale: boolean; peers?: PeerReport | null; operations?: Operations | null };
const format = (n: number | null, unit: string) => (n == null ? '—' : n + unit);
const time = (at: number) => new Date(at * 1000).toLocaleTimeString();

type PeerReport = {
  at: number;
  routes: [string, string, number, number][];
  watch: [string, string][];
  presence: { connected: number; active: number; deleted: number; unresolved: number } | null;
  fleet: {
    full: boolean;
    pending: number;
    checks: { maps: string[]; status: string; start: number; outcome: string | null }[];
  } | null;
};

const core = Object.keys(mapNames).filter(name => name !== 'unresolved');

function PeerPanel({ report }: { report: PeerReport }) {
  const { presence, fleet, watch, routes } = report;
  const pairs = core.flatMap(from => core.filter(to => from !== to).map(to => {
    const row = routes.find(([a, b]) => a === from && b === to);
    const flagged = watch.some(([a, b]) => a === from && b === to);
    const status = !row ? 'No sample' : flagged ? 'Size shift' : row[2] < 100 ? 'Low sample' : 'Observed';
    return { from, to, row, status };
  }));
  const missing = pairs.filter(p => !p.row).length;
  return (
    <section className="glass-panel space-y-3 p-panel" aria-label="Core map routes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Core map routes</h2>
        <span className="text-sm tabular-nums text-th-text-s">Observation only · {time(report.at)}</span>
      </div>
      <Readings items={[
        ['Routes sampled', (pairs.length - missing) + ' / ' + pairs.length],
        ['Size shifts', String(watch.length)],
        ['Connected to maps', presence ? String(presence.connected) : '—'],
        ['Active characters online', presence ? String(presence.active) : '—'],
        ['Pending destinations', fleet ? String(fleet.pending) : '—'],
      ]} />
      {presence && presence.deleted > 0 && (
        <p className="text-sm text-amber-400" role="status">
          Deleted characters still marked online · {presence.deleted}. Recovery safeguards may still block restarts.
        </p>
      )}
      {presence && (presence.connected !== presence.active || presence.unresolved > presence.active + presence.deleted) &&
        <p className="text-sm text-amber-400">Session counts differ. Check for players in transit.</p>}
      {watch.map(([a, b]) => (
        <p className="text-sm text-amber-400" key={a + b}>{mapNames[a]} → {mapNames[b]} · Sustained size shift</p>
      ))}
      <p className="text-sm text-th-text-s">
        {!fleet ? 'Fleet check unavailable.' : fleet.full ? 'All expected links present.' : 'Fleet check incomplete.'}
        {' '}Packet sizes alone cannot confirm travel or trigger recovery.
      </p>
      {fleet?.checks.map(check => (
        <p className="text-sm" key={check.start + check.maps.join()}>
          {check.maps.map(name => mapNames[name]).join(', ')} · Restart {new Date(check.start * 1000).toLocaleString()}
          {' · '}Links {check.status.replaceAll('_', ' ')} · First 10 minutes {check.outcome ?? 'pending'}
        </p>
      ))}
      <details>
        <summary className="cursor-pointer text-sm font-medium text-th-accent">View individual routes</summary>
        <ul className="mt-2 max-h-80 divide-y divide-th-border overflow-auto text-sm">
          {pairs.map(({ from, to, row, status }) => (
            <li key={from + to} className="flex flex-wrap justify-between gap-x-3 py-2">
              <span>{mapNames[from]} → {mapNames[to]}</span>
              <span className={status === 'Observed' ? 'tabular-nums text-th-text-s' : 'tabular-nums text-amber-400'}>
                {row && row[3] + ' B avg · ' + row[2] + ' packets · '}{status}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export function MapPerformance() {
  const url = '/system/map-performance';
  const { data, loading, error, refetch } = useApiSWR('api' + url, () => apiClient.get<History>(url), {
    refreshInterval: 10000,
  });
  const rows = data?.samples ?? [];
  const last = rows.at(-1);
  if (loading) return <p role="status">Reading map activity…</p>;
  if (error) return <ApiError error={error} onRetry={refetch} title="Map readings unavailable" />;
  if (!last)
    return (
      <p className="glass-panel p-panel">Waiting for readings. Check that the host map sampler is running.</p>
    );
  const events = rows.filter((r) => r.events.length || r.udp || r.throttle || (r.peak ?? 0) >= 100).reverse();
  const measured = rows.filter((r) => r.peak != null);
  const config = {
    peak: { label: 'Longest gap', color: 'rgb(var(--th-accent))', format: (n: number) => format(n, ' ms') },
    p95: { label: '95th percentile', color: 'var(--chart-secondary)', format: (n: number) => format(n, ' ms') },
  };
  return (
    <div className="space-y-section">
      {data?.operations && <FleetOperations data={data.operations} />}
      {!data?.stale && data?.peers && <PeerPanel report={data.peers} />}
      {!data?.stale && last.alerts?.length ? <MapWarnings alerts={last.alerts} /> : null}
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">
          Hagga Basin · {data?.stale ? 'Last known readings' : 'Local packet timing'}
        </h2>
        {data?.stale && <p role="status">Updates stopped. Check the host sampler.</p>}
        <Readings
          items={[
            ['Send bursts', format(last.hz, '/s')],
            ['95th percentile gap', format(last.p95, ' ms')],
            ['Longest gap', format(last.peak, ' ms')],
            ['CPU wait', format(last.wait, ' ms/s')],
            ['CPU package', format(last.temp, ' °C')],
            ['Throttle events', format(last.throttle, '')],
            ['Host UDP errors', String(last.udp)],
          ]}
        />
        <p className="text-sm text-th-text-m">
          Updated at {time(last.at)}. Local send timing estimates server cadence. Player ping and frame times are
          unavailable.
        </p>
        <div className="glass-panel space-y-3 p-panel">
          <h3 className="font-semibold">Time between outgoing bursts</h3>
          {measured.length ? (
            <>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-th-text-s">
                <span>Peak · {Math.max(...measured.map((r) => r.peak ?? 0))} ms</span>
                <span>{measured.length} samples</span>
              </div>
              <ChartContainer className="h-52" config={config}>
                <LineChart data={rows} accessibilityLayer margin={{ right: 10, top: 6 }}>
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis
                    stroke="var(--chart-axis)" dataKey="at"
                    tickFormatter={time}
                    minTickGap={30}
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                  />
                  <YAxis stroke="var(--chart-axis)" unit=" ms" width="auto" tickLine={false} axisLine={false} />
                  <ChartTooltip content={ChartTooltipContent} />
                  <Line
                    dataKey="peak"
                    stroke="var(--color-peak)"
                    isAnimationActive={false}
                    strokeWidth={2}
                    dot={measured.length === 1}
                  />
                  <Line
                    dataKey="p95"
                    stroke="var(--color-p95)"
                    isAnimationActive={false}
                    strokeDasharray="5 3"
                    strokeWidth={2}
                    dot={measured.length === 1}
                  />
                </LineChart>
              </ChartContainer>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                <span className="text-th-accent">━ Longest gap</span>
                <span className="text-[color:var(--chart-secondary)]">┄ 95th percentile</span>
              </div>
            </>
          ) : (
            <p className="text-sm text-th-text-m">No local map traffic recorded.</p>
          )}
        </div>
      </section>
      <section className="glass-panel space-y-3 p-panel">
        <h2 className="text-lg font-semibold">All maps · Recent events</h2>
        <p className="text-sm text-th-text-m">
          Newest first. Includes gaps of 100 ms or more. Gaps measure Hagga Basin sends. They do not measure player latency or server tick rate.
        </p>
        {!events.length && <p>No events recorded in this window.</p>}
        <ol className="max-h-96 overflow-auto">
          {events.map((r) => (
            <li key={r.at} className="flex flex-wrap gap-x-4 gap-y-1 border-t border-th-border py-3 text-sm">
              <time className="tabular-nums">{time(r.at)}</time>
              <span className="min-w-36 flex-1">
                {[
                  ...r.events.map(
                    ([map, key, count]) => map.replaceAll('_', ' ') + ' · ' + labels[key] + ' × ' + count,
                  ),
                  r.udp ? 'UDP errors × ' + r.udp : '',
                  r.throttle ? 'Throttles × ' + r.throttle : '',
                  (r.peak ?? 0) >= 100 ? 'Long gap' : '',
                ]
                  .filter(Boolean)
                  .join(' / ')}
              </span>
              <span>{format(r.peak, ' ms')}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
