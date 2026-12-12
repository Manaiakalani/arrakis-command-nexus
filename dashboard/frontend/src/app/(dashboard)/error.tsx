'use client';

import { RecoveryPanel } from '@/components/RecoveryPanel';
import { useEffect } from 'react';

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[DashboardError]', error);
  }, [error]);

  return <RecoveryPanel retry={reset} digest={error.digest} />;
}
