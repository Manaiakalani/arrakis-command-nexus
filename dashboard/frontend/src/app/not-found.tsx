import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-th-bg px-4 py-10">
      <section className="glass-panel arrakis-horizon w-full max-w-3xl p-6 sm:p-10">
        <p className="text-sm font-medium text-th-text-m">Arrakis Command Nexus · 404</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-th-text">Page not found</h1>
        <p className="mt-3 max-w-xs text-sm leading-6 text-th-text-m">
          Check the link or choose a destination below.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/" className="dune-button">Overview</Link>
          <Link href="/public" className="dune-button-muted">Server status</Link>
        </div>
      </section>
    </main>
  );
}
