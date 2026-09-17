import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The mission's shell (spec 029).
 *
 * Shaped like the form — a heading, two objectives, three slots and a link box —
 * so the page does not jump when the visitor's state arrives. It states NO
 * figure: the award and the allowance are read per visitor, and a shell renders
 * before either exists, so any number here would be invented.
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-150 flex-1 px-4 py-8"
      label="Loading the mission…"
    >
      <Skeleton className="h-4 w-40" />
      <Skeleton className="mt-6 h-6 w-64" />
      <Skeleton className="mt-2 h-10 w-full" />
      <div className="mt-8 space-y-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-24 w-full rounded-2xl" />
        ))}
      </div>
      <Skeleton className="mt-6 h-12 w-full rounded-full" />
    </SkeletonPage>
  );
}
