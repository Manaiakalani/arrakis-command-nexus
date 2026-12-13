import { CardSkeleton, Skeleton, TableSkeleton } from '@/components/Skeleton';

export default function LoadingCharacters() {
  return <div role="status" aria-label="Opening characters" className="space-y-section">
    <Skeleton className="h-9 w-48" />
    <Skeleton className="h-5 w-full max-w-md" />
    <Skeleton className="h-24 w-full" />
    <div className="grid gap-section xl:grid-cols-[2fr_3fr]">
      <TableSkeleton rows={8} />
      <div className="space-y-section"><CardSkeleton /><TableSkeleton /></div>
    </div>
  </div>;
}
