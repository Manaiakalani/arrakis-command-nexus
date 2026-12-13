import { Skeleton, TableSkeleton } from '@/components/Skeleton';

export default function LoadingPlayers() {
  return <div role="status" aria-label="Opening Players" className="space-y-section">
    <div className="flex h-11 items-center justify-between"><Skeleton className="h-8 w-28" /><Skeleton className="h-11 w-28" /></div>
    <div className="flex h-11 items-center justify-between gap-2 sm:justify-start">
      {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-5 w-16" />)}
    </div>
    <TableSkeleton rows={6} />
  </div>;
}
