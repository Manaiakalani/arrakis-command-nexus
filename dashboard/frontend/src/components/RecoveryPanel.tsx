import Link from 'next/link';
import { RefreshCcw } from 'lucide-react';

export function RecoveryPanel({ retry, digest }: { retry: () => void; digest?: string }) {
  return (
    <section className="glass-panel mx-auto mt-10 max-w-lg p-6 sm:p-8">
      <div role="alert">
        <h2 className="text-2xl font-semibold tracking-tight text-th-text">This view couldn’t load</h2>
        <p className="mt-2 text-sm leading-6 text-th-text-m">
          Try loading the view again. If you just submitted a change, check its status before repeating it.
        </p>
        {digest && <p className="mt-3 break-all text-sm text-th-text-m">Error reference <code>{digest}</code></p>}
      </div>
      <div className="mt-5 flex flex-wrap gap-3">
        <button type="button" className="dune-button gap-2" onClick={retry}>
          <RefreshCcw aria-hidden="true" className="size-4" /> Try again
        </button>
        <Link href="/" className="dune-button-muted">Return to overview</Link>
      </div>
    </section>
  );
}
