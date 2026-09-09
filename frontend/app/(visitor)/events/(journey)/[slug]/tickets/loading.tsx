import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonList } from "@/components/layout/skeletons/skeleton-list";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The ticket-selection shell (frontend-architecture-refactor FR-024).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The most important shell to get right, and the easiest to get wrong.
 *
 * This is the screen whose real content is remaining quota and prices. A
 * placeholder that showed either would be inventing live inventory — and a
 * guest who reads "2 left" from a skeleton and hurries is being misled by the
 * loading state itself (FR-025, Constitution Principle VII).
 *
 * So the rows are grey blocks and the summary panel is an empty frame.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-6xl flex-1 px-6 pt-2 pb-14"
      label="Loading tickets…"
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_362px] lg:items-start">
        <SkeletonList rows={3} />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    </SkeletonPage>
  );
}
