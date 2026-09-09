import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The visitor area's default shell (frontend-architecture-refactor FR-024b).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Deliberately shapeless, and that is not laziness.
 *
 * Every visitor route now declares its own shell, and `/` is a redirect — so
 * this one stands in for no page that exists. Any arrangement it asserted would
 * be a guess about a route nobody has written yet, and a wrong guess here is
 * exactly the mismatch FR-024a exists to prevent. It used to assert one: a
 * heading over three full-width stacked cards, which is what the listing's grid
 * was reflowing away from.
 *
 * It stays rather than being deleted so a route added tomorrow paints a frame
 * instead of a blank screen. Its job is the container, not the contents.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-5xl flex-1 px-6 py-10"
      label="Loading…"
    >
      <Skeleton className="h-8 w-64" />
    </SkeletonPage>
  );
}
