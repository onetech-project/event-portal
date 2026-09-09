import { Skeleton } from "@/components/ui/skeleton";

/**
 * Carries no data by construction — there is no prop to pass a figure through.
 * The full statement of why lives in `skeleton-page.tsx`
 * (frontend-architecture-refactor FR-024, FR-025).
 */

/** A line of text, sized by width so a paragraph reads as a paragraph. */
export function SkeletonLine({ className = "w-full" }: { className?: string }) {
  return <Skeleton className={`h-4 ${className}`} />;
}
