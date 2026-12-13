import { MapCardSkeleton, Skeleton } from '@/components/Skeleton';

export default function LoadingMaps() {
  return <div role="status" aria-label="Opening maps" className="space-y-section">
    <Skeleton className="h-16 w-52" />
    <div className="grid items-start gap-section xl:grid-cols-[minmax(0,1fr)_21rem]">
      <Skeleton className="aspect-square min-h-[70dvh]" />
      <div className="space-y-section"><Skeleton className="h-20" /><MapCardSkeleton /><MapCardSkeleton /></div>
    </div>
  </div>;
}
