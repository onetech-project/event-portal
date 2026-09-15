import { ChevronLeft } from "lucide-react";
import Link from "next/link";

import { StatusBadge } from "@/components/shared/status-badge";
import { EventTabNav } from "@/components/shared/event-detail/event-tab-nav";
import { type EventTabId } from "@/lib/event-detail/tabs";

/**
 * The event detail's frame (spec 027 FR-230): a header and a tab set beneath it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SUMMARY CARD ROW IS GONE (FR-241), AND WHAT IT CARRIED DID NOT VANISH.
 *
 * It held two things. The REVENUE moved to the orders page, where every order
 * behind the figure already lives (FR-242) — the number and its evidence are now
 * on one screen. The STATUS is the badge below, taken from the event record this
 * page already loads, so it costs no request and did not keep the deleted
 * `/summary` endpoint alive.
 *
 * `settled_orders` was the third figure and is deliberately NOT re-homed: the
 * orders page's PAID card is the same number with its rows one click away.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ONE SHELL FOR BOTH WORKSPACES. The Super Admin reaches it at
 * `/super-admin/events/[id]` and an event Admin at `/admin/event`; what differs
 * is `basePath`, whether `headerAction` is given (the delete control, FR-229),
 * and nothing else. Two shells would drift on the tab order, which FR-230 fixes.
 *
 * A SERVER COMPONENT. The active tab comes from `searchParams`, the nav is
 * links, and each tab's body is passed in already rendered — so a tab change is
 * a navigation rather than a client state transition, and every scenario can
 * `goto` a tab instead of clicking to it.
 */
export function EventDetailShell({
  title,
  subtitle,
  basePath,
  active,
  isAdmin,
  status,
  backHref,
  headerAction,
  children,
}: {
  title: string;
  subtitle?: string;
  /** `/super-admin/events/<id>` or `/admin/event`. */
  basePath: string;
  active: EventTabId;
  isAdmin: boolean;
  /**
   * The event's STORED status — DRAFT, PUBLISHED or COMPLETED (FR-241).
   *
   * Rendered through the shared badge so the colour matches the row that was
   * clicked to get here (FR-244). It arrives on the event record, so this is
   * not a second read.
   */
  status: string;
  /**
   * Where the back control returns to, WITH the list's page and filters
   * (spec 027 FR-250) — e.g. `/super-admin/events?status=DRAFT&page=3`.
   *
   * ABSENT FOR AN EVENT ADMIN, and the absence is the control. They hold one
   * event and `/admin` redirects to it (FR-232), so there is no list behind
   * them — a back button would be a promise this workspace cannot keep. Same
   * reasoning as `headerAction` below.
   */
  backHref?: string;
  /** The delete control, for a Super Admin only. Absent is the control. */
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className="mx-auto w-full flex-1 space-y-6 px-6 py-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          {/*
            A LINK, never `router.back()`. A deep link or a reload has no history
            entry, so a history-based control silently does nothing on exactly
            the page an operator is most likely to have bookmarked.
          */}
          {backHref ? (
            <Link
              href={backHref}
              className="mb-2 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <ChevronLeft aria-hidden className="size-4" />
              Back to events
            </Link>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            <StatusBadge status={status} />
          </div>
          {subtitle ? (
            <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        {/*
          The delete control lives HERE, in the header, rather than in a danger
          zone at the bottom of the page. The tab layout has no bottom to put
          one at: a danger zone below the Fees tab would be reachable from one
          tab and invisible from six.
        */}
        {headerAction ? (
          <div className="flex flex-wrap items-center gap-2">
            {headerAction}
          </div>
        ) : null}
      </header>

      {/*
        `lg:items-start` is what lets the rail be sticky (FR-239). Without it the
        grid stretches both cells to the row's height, so the rail's box is as
        tall as the content beside it and `position: sticky` has nowhere to
        travel — it stays put and looks like it simply did not work.

        `min-w-0` on the body is what stops a wide child — the inventory table —
        forcing the whole grid wider than the page. A grid item's default
        `min-width: auto` refuses to shrink below its content.
      */}
      <div className="gap-8 lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start">
        <EventTabNav basePath={basePath} active={active} isAdmin={isAdmin} />
        <div className="mt-6 min-w-0 lg:mt-0">{children}</div>
      </div>
    </main>
  );
}
