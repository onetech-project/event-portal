import { Skeleton } from "@/components/ui/skeleton";

/**
 * Carries no data by construction — there is no prop to pass a figure through.
 * The full statement of why lives in `skeleton-page.tsx`
 * (frontend-architecture-refactor FR-024, FR-025).
 */

/** A page heading and its subtitle. */
export function SkeletonHeading() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-4 w-96 max-w-full" />
    </div>
  );
}
