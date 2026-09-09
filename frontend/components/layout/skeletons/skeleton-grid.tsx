import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonLine } from "./skeleton-line";

/**
 * Carries no data by construction — there is no prop to pass a figure through.
 * The full statement of why lives in `skeleton-page.tsx`
 * (frontend-architecture-refactor FR-024, FR-025).
 */

/**
 * One cell of a card grid: a media band over three lines.
 *
 * The band is not decoration — the real card carries a 144px image or a grey
 * placeholder of the same height, so a shell without it is a different shape and
 * the page jumps when the images arrive (frontend-architecture-refactor FR-024a).
 *
 * Not exported: `SkeletonGrid` is its only caller.
 */
function SkeletonGridCard() {
  return (
    <Card className="h-full overflow-hidden pt-0">
      <Skeleton className="h-36 w-full rounded-none" />
      <CardContent className="space-y-2">
        <Skeleton className="h-5 w-2/3" />
        <SkeletonLine className="w-1/2" />
        <SkeletonLine className="w-3/5" />
      </CardContent>
    </Card>
  );
}

/**
 * A responsive card grid, mirroring the listing's own breakpoints.
 *
 * `cells` is a layout constant, never derived from data. A grid rendered with
 * one cell is not a grid, so the arrangement FR-024a requires needs enough of
 * them to read as one — and a grey tile states nothing a guest could act on,
 * which is what FR-025 actually forbids (FR-025a).
 */
export function SkeletonGrid({ cells = 6 }: { cells?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: cells }, (_, index) => (
        <SkeletonGridCard key={index} />
      ))}
    </div>
  );
}
