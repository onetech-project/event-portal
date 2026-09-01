import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/ui/page-skeleton";

/**
 * The ticket-lookup shell (frontend-architecture-refactor FR-024).
 *
 * No verdict, and that is the whole rule here: this page's content IS a ticket
 * state, so a placeholder that resembled "Valid" would be read as one at a gate
 * (FR-025).
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-md flex-1 px-6 py-10"
      label="Checking ticket…"
    >
      <Skeleton className="mb-6 h-8 w-48" />
      <Skeleton className="h-56 w-full rounded-xl" />
    </SkeletonPage>
  );
}
