import { useNow } from '@/lib/now';

function formatCountdown(target?: string | null, now = Date.now()) {
  if (!target) {
    return 'Not scheduled';
  }

  const remainingMs = new Date(target).getTime() - now;
  if (remainingMs <= 0) {
    return 'Due now';
  }

  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [days > 0 ? `${days}d` : null, hours > 0 || days > 0 ? `${hours}h` : null, `${minutes}m`, `${seconds}s`].filter(Boolean);
  return parts.join(' ');
}

/** Isolated 1-second countdown so it doesn't re-render the entire page */
export function RestartCountdown({ targetTime }: { targetTime?: string | null }) {
  const now = useNow(1000);
  return <p className="mt-2 text-lg font-semibold text-th-text">{formatCountdown(targetTime, now)}</p>;
}
