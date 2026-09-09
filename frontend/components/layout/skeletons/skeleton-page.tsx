/**
 * The frame every route's `loading.tsx` is built from
 * (frontend-architecture-refactor FR-024, FR-025).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NOTHING IN THIS DIRECTORY MAY CARRY A FIGURE.
 *
 * Not a price, not a remaining-quota count, not an order status, not a ticket
 * state. A shell is rendered before the data it frames exists, so any number in
 * it is either invented or stale — and both are worse than a grey block. A
 * placeholder reading "0 left" or "Rp 0" is a lie a guest can act on, and a
 * skeleton showing "PAID" over an unpaid order is a lie they will act on
 * immediately (FR-025, Constitution Principle VII).
 *
 * These components take no data by construction. That is the enforcement: there
 * is no prop to pass a figure through. `skeleton-page.test.tsx` additionally
 * audits every `app/**\/loading.tsx` for one, because construction only
 * constrains these components — not what a shell puts beside them.
 * ─────────────────────────────────────────────────────────────────────────────
 */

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
