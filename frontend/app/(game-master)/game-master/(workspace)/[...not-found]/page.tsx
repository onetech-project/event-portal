import { notFound } from "next/navigation";

/**
 * Every address under /game-master that matches no other route.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `not-found.tsx` ALONE DOES NOT DO THIS, WHICH IS THE WHOLE REASON THIS EXISTS.
 *
 * A nested `not-found.tsx` catches `notFound()` thrown by a page INSIDE its
 * segment. A URL matching no route at all never enters the segment, so Next
 * renders the ROOT `app/not-found.tsx` — the guest page, with the site header
 * and footer. A signed-in operator who mistyped an address was shown the public
 * site and offered links to the event listing.
 *
 * This catch-all pulls those addresses back into the workspace: it matches, and
 * immediately calls `notFound()`, which the sibling `not-found.tsx` then
 * answers inside this workspace's own layout.
 *
 * Named `[...not-found]` for what it IS. The segment name is never read — the
 * page ignores its params and does nothing but refuse — so the directory is
 * pure documentation, and `[...missing]` said less.
 *
 * It sits alongside the single-segment dynamic route and does not shadow it —
 * Next prefers the more specific match, so one segment is still a ticket code
 * and only deeper or unmatched paths reach here.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function GameMasterCatchAll(): never {
  notFound();
}
