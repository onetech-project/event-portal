import { SkeletonGrid } from "@/components/layout/skeletons/skeleton-grid";
import { SkeletonHeading } from "@/components/layout/skeletons/skeleton-heading";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The event listing's shell (frontend-architecture-refactor FR-024, FR-024a).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Shaped like the page it stands in for, which is the whole point of it.
 *
 * The wrapper repeats the listing's own width, padding and heading spacing, and
 * the cells repeat its 1 → 2 → 3 column breakpoints with the media band each
 * real card carries. Before this existed the group's shell painted three
 * full-width stacked cards here, so the frame reflowed the moment the real grid
 * arrived — framed, but not corresponding, which is the distinction FR-024a
 * draws.
 *
 * Six cells is a layout constant. It is not a claim about how many events are on
 * sale, and no figure appears anywhere in it (FR-025, FR-025a).
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-[calc(100dvw-10rem)] flex-1 px-6 py-10"
      label="Loading events…"
    >
      <div className="mb-8">
        <SkeletonHeading />
      </div>
      <SkeletonGrid cells={6} />
    </SkeletonPage>
  );
}
