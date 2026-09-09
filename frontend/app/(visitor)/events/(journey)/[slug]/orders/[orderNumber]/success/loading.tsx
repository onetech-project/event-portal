import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The confirmation shell (frontend-architecture-refactor FR-024).
 *
 * Carries no outcome. This address serves every settled ending — paid, expired
 * and cancelled — so a shell that looked like a success would congratulate a
 * guest whose order had just expired (FR-025).
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-2xl flex-1 px-6 py-10"
      label="Loading your order…"
    >
      <div className="space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    </SkeletonPage>
  );
}
