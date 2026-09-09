import { SkeletonHeading } from "@/components/layout/skeletons/skeleton-heading";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";
import { SkeletonTable } from "@/components/layout/skeletons/skeleton-table";

/**
 * The admin area's shell (frontend-architecture-refactor FR-024).
 *
 * Every console screen is a heading over a table or a list, so one shell covers
 * the area and a screen added later inherits it. No counts, statuses or amounts
 * (FR-025).
 */
export default function Loading() {
  return (
    <SkeletonPage label="Loading…">
      <div className="mb-6">
        <SkeletonHeading />
      </div>
      <SkeletonTable rows={5} />
    </SkeletonPage>
  );
}
