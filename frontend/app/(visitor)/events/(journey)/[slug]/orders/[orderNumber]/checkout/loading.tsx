import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonPage } from "@/components/layout/skeletons/skeleton-page";

/**
 * The payment shell (frontend-architecture-refactor FR-024).
 *
 * A square where the QR will be, and nothing that could be mistaken for a
 * payment state. "Awaiting payment", an amount or a countdown rendered here
 * would describe a payment session that does not exist yet (FR-025).
 */
export default function Loading() {
  return (
    <SkeletonPage
      className="mx-auto w-full max-w-2xl flex-1 px-6 py-10"
      label="Loading payment…"
    >
      <div className="space-y-6">
        <Skeleton className="mx-auto aspect-square w-64 rounded-xl" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    </SkeletonPage>
  );
}
