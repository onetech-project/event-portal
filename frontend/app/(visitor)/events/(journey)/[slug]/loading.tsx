import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The event detail shell (frontend-architecture-refactor FR-024).
 *
 * Shaped like the page it stands in for — a full-bleed banner with the content
 * sheet rising over its foot — so the layout does not jump when the real content
 * arrives. It carries no dates, no venue and no ticket figures (FR-025).
 */
export default function Loading() {
  return (
    <div className="flex-1">
      <Skeleton className="aspect-square w-full rounded-none sm:aspect-2/1" />
      <SkeletonPage
        className="mx-auto -mt-8 w-full max-w-5xl flex-1 rounded-t-2xl bg-background px-6 py-8"
        label="Loading event…"
      >
        <Skeleton className="h-16 w-full rounded-xl" />
        <div className="mt-6 space-y-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      </SkeletonPage>
    </div>
  );
}
