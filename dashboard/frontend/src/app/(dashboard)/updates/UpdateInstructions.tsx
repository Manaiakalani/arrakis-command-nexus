import { AlertCircle } from 'lucide-react';

export function UpdateInstructions({ hostInfo }: {
  hostInfo: { ssh_user: string; ssh_host: string; server_dir: string } | null;
}) {
  return (
      <details className="glass-panel p-panel">
        <summary className="dune-focus cursor-pointer text-lg font-semibold">Manual update instructions</summary>
        <p className="mt-2 text-sm text-th-text-m">
          Use <strong>Apply Update</strong> above for one-click updates, or run these steps manually on the host:
        </p>

        <div className="mt-4 space-y-4">
          {[
            { label: 'SSH into the host server', cmd: `ssh ${hostInfo?.ssh_user ?? '<your-user>'}@${hostInfo?.ssh_host ?? '<your-host>'}` },
            { label: 'Navigate to the server directory', cmd: `cd ${hostInfo?.server_dir ?? '~/dune-server-docker'}` },
            { label: 'Run the update script', cmd: './dune update', note: 'Downloads the latest server files via SteamCMD, loads new Docker images, and optionally restarts the server.' },
          ].map((step, index) => (
            <div key={index} className="flex gap-4">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-sm font-bold text-amber-800 dark:text-amber-300">
                {index + 1}
              </div>
              <div>
                <p className="font-semibold text-th-text">{step.label}</p>
                <pre className="mt-2 overflow-x-auto rounded-lg border border-th-border bg-th-surface-s/80 dark:bg-black/30 p-3 text-xs font-mono text-th-text-m">
                  {step.cmd}
                </pre>
                {step.note && <p className="mt-2 text-xs text-th-text-s">{step.note}</p>}
              </div>
            </div>
          ))}

          <div className="mt-6 rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4">
            <div className="flex items-start gap-3">
              <AlertCircle aria-hidden="true" className="h-5 w-5 shrink-0 text-blue-500" />
              <ul className="space-y-1 text-xs text-th-text-m">
                <li>• The update process downloads new server files from Steam</li>
                <li>• Updating requires restarting the server (brief downtime)</li>
                <li>• Players should be notified before updating — use the announcements feature</li>
                <li>• Verify a recent backup before updating. Automatic backup attempts can fail.</li>
              </ul>
            </div>
          </div>
        </div>
      </details>
  );
}
