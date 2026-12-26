const names: Record<number, string> = {
  1: 'Hagga Basin', 2: 'Overmap', 3: 'Arrakeen', 4: 'Harko Village', 8: 'Deep Desert',
  19: 'Station 89', 20: 'Station 152', 21: 'Station 24', 22: 'Station 195', 23: 'Station 136', 38: 'Polar Cap',
};
const map = (id: number) => names[id] ?? 'Partition ' + id;
const stamp = (t: number) => new Date(t * 1000).toLocaleString(undefined, {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
});
const labels = {
  request: 'Wake requested', queued: 'Travel queued', cleared: 'Queue cleared', ready: 'Map ready',
  departure: 'Travel started', join: 'Player joined', failure: 'Travel failure',
};

export type Operations = {
  at: number;
  audit_at: number;
  token: { level: 'ok' | 'soon' | 'urgent' | 'expired'; days: number } | null;
  udp: { partition: number; queue: number | null; drops: number | null; state: string }[];
  queues: { partition: number; since: number }[];
  events: { at: number; event: keyof typeof labels; partition: number }[];
  history: { start: number; partition: number; status: string; source: string; seconds: number | null; outcome: string | null }[];
};

export function FleetOperations({ data }: { data: Operations }) {
  const { udp, queues, token, history, events } = data;
  const warn = token && token.level !== 'ok';
  const pressure = udp.filter(r => r.drops || r.queue);
  return (
    <section className="space-y-3" aria-label="Fleet operations">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Fleet operations</h2>
        <span className="text-sm text-th-text-s">Observed {stamp(data.at)}</span>
      </div>
      <div className="glass-panel flex flex-wrap items-center justify-between gap-2 p-panel text-sm">
        <span className="font-medium">Hosting token</span>
        <span role={warn ? 'status' : undefined}
          className={token?.level === 'urgent' || token?.level === 'expired' ? 'text-red-400' :
            warn ? 'text-amber-400' : 'text-th-text-s'}>
          {!token ? 'Expiry unavailable' : token.level === 'expired' ? 'Reported expiry has passed' :
            'Reported expiry in ' + token.days + (token.days === 1 ? ' day' : ' days')}
          {warn && ' · Review renewal before maintenance'}
        </span>
      </div>
      <details className="glass-panel p-panel">
        <summary className="cursor-pointer font-medium">
          UDP receive queues · {udp.length} ready maps · {pressure.length} with backlog or drops
        </summary>
        <ul className="mt-3 max-h-72 divide-y divide-th-border overflow-y-auto text-sm">
          {udp.map(row => (
            <li key={row.partition} className="flex flex-wrap justify-between gap-x-4 py-2">
              <span>{map(row.partition)}</span>
              <span className={row.drops || row.state === 'growing' ? 'text-amber-400' : 'text-th-text-s'}>
                {row.queue == null ? 'Unavailable' : row.queue + ' B · ' + row.state}
                {' · '}{row.drops == null ? 'Drop delta unknown' : row.drops + ' new drops'}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-th-text-m">Changes since the preceding sample. Replaced sockets need a new baseline.</p>
      </details>
      <div className="grid min-w-0 gap-3 lg:grid-cols-2">
        <section className="glass-panel min-w-0 space-y-2 p-panel">
          <h3 className="font-semibold">Travel timeline</h3>
          {queues.map(q => <p key={q.partition} className="text-sm text-amber-400">
            {map(q.partition)} · Queued for at least {Math.max(0, data.audit_at - q.since)}s
          </p>)}
          <p className="text-sm text-th-text-m">Times show when events were observed. A join may be a login or transfer.</p>
          {!events.length && <p className="text-sm">No recent travel observations.</p>}
          <ol className="max-h-72 divide-y divide-th-border overflow-y-auto text-sm">
            {events.map((event, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-x-3 py-2">
                <span className={event.event === 'failure' ? 'text-red-400' : ''}>
                  {map(event.partition)} · {labels[event.event]}
                </span>
                <time className="text-th-text-s">{stamp(event.at)}</time>
              </li>
            ))}
          </ol>
        </section>
        <section className="glass-panel min-w-0 space-y-2 p-panel">
          <h3 className="font-semibold">Core recovery history</h3>
          {!history.length && <p className="text-sm">No recorded recoveries.</p>}
          <ol className="max-h-72 divide-y divide-th-border overflow-y-auto text-sm">
            {history.map(r => (
              <li key={r.partition + '-' + r.start} className="space-y-1 py-2">
                <div className="flex flex-wrap justify-between gap-x-3">
                  <span>{map(r.partition)} · {r.source === 'unknown' ? 'Cause unknown' : r.source}</span>
                  <time className="text-th-text-s">{stamp(r.start)}</time>
                </div>
                <p className={r.outcome === 'relapsed' ? 'text-red-400' : 'text-th-text-s'}>
                  Links {r.status.replaceAll('_', ' ')}{r.seconds != null && ' in ' + r.seconds + 's'}
                  {' · '}10 min {r.outcome ?? 'pending'}
                </p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </section>
  );
}
