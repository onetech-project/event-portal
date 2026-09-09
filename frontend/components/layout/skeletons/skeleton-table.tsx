import { Skeleton } from "@/components/ui/skeleton";

/**
 * Carries no data by construction — there is no prop to pass a figure through.
 * The full statement of why lives in `skeleton-page.tsx`
 * (frontend-architecture-refactor FR-024, FR-025).
 */

/**
 * A table's frame: a header band and evenly spaced rows.
 *
 * The column count is a shape, not a claim about the data — every admin table
 * this stands in for has between four and six, and a placeholder that guessed
 * per-table would be more code for a difference nobody perceives at 200ms.
 */
export function SkeletonTable({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      <Skeleton className="h-9 w-full" />
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  );
}
