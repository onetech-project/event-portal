import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/ui/page-skeleton";

/**
 * The ticket-validation shell (frontend-architecture-refactor FR-024, FR-024b).
 *
 * A narrow single column, matching the page's own `max-w-md`. It inherited the
 * visitor group's full-width shell before this existed, so the content column
 * shrank by two thirds the instant the real page arrived.
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-md flex-1 px-6 py-10"
      label="Loading…"
    >
      <div className="mb-6 space-y-2">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <Skeleton className="h-44 w-full rounded-xl" />
    </SkeletonPage>
  );
}
