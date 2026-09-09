import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The shell for the purchase journey's shared chrome (frontend-architecture-refactor FR-024c).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This is the one shell that cannot live where it frames.
 *
 * `(journey)/[slug]/layout.tsx` fetches the event, and a segment's own shell is
 * nested INSIDE its layout — so while that fetch runs, the boundary in
 * `[slug]/loading.tsx` does not exist yet and cannot catch anything. The
 * fallback comes from here, the segment above.
 *
 * It only shows on a cold load: navigating in from the listing, the layout is
 * already mounted. That is why the mismatch it replaces was invisible in normal
 * use and appeared only on a direct link or a refresh.
 *
 * Shaped like the event chrome — full-bleed banner with the content sheet rising
 * over its foot — and NOT like the listing grid.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why BOTH the listing and the journey sit in route groups.
 *
 * The first attempt put only the listing in a group and left this shell at
 * `events/`. That does not isolate anything: a shell at `events/` wraps every
 * child, groups included, so a cold `/events` painted this banner skeleton with
 * the grid skeleton nested inside it — the listing framed as an event.
 *
 * A group is not a boundary; it is a folder that does not appear in the URL. To
 * give two sibling shapes two shells, BOTH need their own group, and `events/`
 * itself must hold no shell at all (FR-024e).
 * ─────────────────────────────────────────────────────────────────────────────
 * ─────────────────────────────────────────────────────────────────────────────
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
