import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonLine } from "./skeleton-line";

/**
 * Carries no data by construction — there is no prop to pass a figure through.
 * The full statement of why lives in `skeleton-page.tsx`
 * (frontend-architecture-refactor FR-024, FR-025).
 */

/**
 * One card in a list — an event, a ticket type, a package.
 *
 * Deliberately uniform: a shell that varied its shape per row would be
 * pretending to know how many rows there are and what is in them.
 *
 * Not exported: `SkeletonList` is its only caller, and the colocated-test rule
 * counts exports rather than declarations, so it is covered by the list's test.
 */
function SkeletonCard() {
  return (
    <Card>
      <CardContent className="space-y-3">
        <Skeleton className="h-5 w-1/3" />
        <SkeletonLine className="w-1/2" />
        <SkeletonLine className="w-2/3" />
      </CardContent>
    </Card>
  );
}

/** A stack of list cards. */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }, (_, index) => (
        <SkeletonCard key={index} />
      ))}
    </div>
  );
}
