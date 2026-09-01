import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The shaped placeholders every route's `loading.tsx` is built from
 * (frontend-architecture-refactor FR-024, FR-025).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOTHING IN HERE MAY CARRY A FIGURE.
 *
 * Not a price, not a remaining-quota count, not an order status, not a ticket
 * state. A shell is rendered before the data it frames exists, so any number in
 * it is either invented or stale — and both are worse than a grey block. A
 * placeholder reading "0 left" or "Rp 0" is a lie a guest can act on, and a
 * skeleton showing "PAID" over an unpaid order is a lie they will act on
 * immediately (FR-025, Constitution Principle VII).
 *
 * These components take no data by construction. That is the enforcement: there
 * is no prop to pass a figure through.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/** A line of text, sized by width so a paragraph reads as a paragraph. */
export function SkeletonLine({ className = "w-full" }: { className?: string }) {
  return <Skeleton className={`h-4 ${className}`} />;
}

/** A page heading and its subtitle. */
export function SkeletonHeading() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-4 w-96 max-w-full" />
    </div>
  );
}

/**
 * One card in a list — an event, a ticket type, a package.
 *
 * Deliberately uniform: a shell that varied its shape per row would be
 * pretending to know how many rows there are and what is in them.
 */
export function SkeletonCard() {
  return (
    <Card>
      <CardContent className="space-y-3">
        <Skeleton className="h-5 w-1/3" />
        <SkeletonLine className="w-1/2" />
        <SkeletonLine className="w-2/3" />
      </CardContent>
    </Card>
  );
}

/**
 * One cell of a card grid: a media band over three lines.
 *
 * The band is not decoration — the real card carries a 144px image or a grey
 * placeholder of the same height, so a shell without it is a different shape and
 * the page jumps when the images arrive (frontend-architecture-refactor FR-024a).
 */
export function SkeletonGridCard() {
  return (
    <Card className="h-full overflow-hidden pt-0">
      <Skeleton className="h-36 w-full rounded-none" />
      <CardContent className="space-y-2">
        <Skeleton className="h-5 w-2/3" />
        <SkeletonLine className="w-1/2" />
        <SkeletonLine className="w-3/5" />
      </CardContent>
    </Card>
  );
}

/**
 * A responsive card grid, mirroring the listing's own breakpoints.
 *
 * `cells` is a layout constant, never derived from data. A grid rendered with
 * one cell is not a grid, so the arrangement FR-024a requires needs enough of
 * them to read as one — and a grey tile states nothing a guest could act on,
 * which is what FR-025 actually forbids (FR-025a).
 */
export function SkeletonGrid({ cells = 6 }: { cells?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: cells }, (_, index) => (
        <SkeletonGridCard key={index} />
      ))}
    </div>
  );
}

/** A stack of list cards. */
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }, (_, index) => (
        <SkeletonCard key={index} />
      ))}
    </div>
  );
}

/**
 * A table's frame: a header band and evenly spaced rows.
 *
 * The column count is a shape, not a claim about the data — every admin table
 * this stands in for has between four and six, and a placeholder that guessed
 * per-table would be more code for a difference nobody perceives at 200ms.
 */
export function SkeletonTable({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden>
      <Skeleton className="h-9 w-full" />
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  );
}

/**
 * The frame a whole page sits in, so the shell has the page's real width and
 * padding rather than being a spinner in the middle of nowhere.
 *
 * `aria-busy` and a polite live label: a screen reader is told the page is
 * loading once, rather than reading out a wall of empty boxes.
 */
export function SkeletonPage({
  className = "mx-auto w-full max-w-5xl flex-1 px-6 py-8",
  label = "Loading…",
  children,
}: {
  className?: string;
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <main className={className} aria-busy="true" aria-label={label}>
      <span className="sr-only" role="status">
        {label}
      </span>
      {children}
    </main>
  );
}
