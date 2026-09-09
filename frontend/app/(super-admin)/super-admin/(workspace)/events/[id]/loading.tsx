import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonHeading } from "@/components/layout/skeletons/skeleton-heading";
import { SkeletonList } from "@/components/layout/skeletons/skeleton-list";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The event editor's shell (frontend-architecture-refactor FR-024).
 *
 * Six reads back this page, so it is the admin screen most worth framing. The
 * form, the content editor and the two collections are shapes only — no quota,
 * no sold count, no prices (FR-025).
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-4xl flex-1 space-y-8 px-6 py-8"
      label="Loading event…"
    >
      <SkeletonHeading />
      <Skeleton className="h-96 w-full rounded-xl" />
      <SkeletonList rows={2} />
    </SkeletonPage>
  );
}
