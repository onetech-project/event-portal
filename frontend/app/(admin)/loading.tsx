import {
  SkeletonHeading,
  SkeletonPage,
  SkeletonTable,
} from "@/components/ui/page-skeleton";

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
