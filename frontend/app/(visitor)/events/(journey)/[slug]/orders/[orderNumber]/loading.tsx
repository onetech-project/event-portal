import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The holder-forms shell (frontend-architecture-refactor FR-024).
 *
 * One card per holder is the page's real shape, so the shell shows cards — but
 * it cannot know how many, and guessing high would make the page shrink as it
 * loads. Two is the shape; the order status and total are absent by rule
 * (FR-025).
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-6xl flex-1 px-6 py-10"
      label="Loading your order…"
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="space-y-6">
          <Skeleton className="h-72 w-full rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    </SkeletonPage>
  );
}
