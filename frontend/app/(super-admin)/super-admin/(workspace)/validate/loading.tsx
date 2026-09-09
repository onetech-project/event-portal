import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The gate-validation shell (frontend-architecture-refactor FR-024b).
 *
 * Narrow, matching the page's `max-w-md`, and carrying no verdict: this screen's
 * real content is whether a ticket is valid, so a placeholder resembling one
 * would be read as an answer by someone standing at a door (FR-025).
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-md flex-1 px-6 py-8"
      label="Loading…"
    >
      <Skeleton className="mb-6 h-7 w-44" />
      <Skeleton className="h-48 w-full rounded-xl" />
    </SkeletonPage>
  );
}
