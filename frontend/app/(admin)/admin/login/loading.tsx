import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/ui/page-skeleton";

/**
 * The sign-in shell (frontend-architecture-refactor FR-024b).
 *
 * A narrow, vertically centred form. It inherited the console's wide table
 * shell before this existed — a five-row table standing in for two inputs and a
 * button, at four times the width.
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-6 py-10"
      label="Loading…"
    >
      <Skeleton className="mb-6 h-7 w-40" />
      <div className="space-y-4">
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-10 w-full rounded-lg" />
        <Skeleton className="h-9 w-full rounded-lg" />
      </div>
    </SkeletonPage>
  );
}
