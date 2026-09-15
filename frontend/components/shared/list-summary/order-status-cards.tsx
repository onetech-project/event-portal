import Link from "next/link";

import { Card, CardContent } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  statusVisual,
  type StatusVariant,
} from "@/components/shared/status-badge";
import type { OrderListSummary } from "@/types/order/order";

/**
 * The icon's colour per variant.
 *
 * The BADGE paints a wash plus coloured text; a bare icon needs the foreground
 * alone, so the two cannot share one class string. The VARIANT is still the
 * shared module's — only its rendering differs here, which is what keeps the
 * card and the list's badge from drifting.
 */
const ICON_COLOUR: Record<
  "text" | "background",
  Record<StatusVariant, string>
> = {
  text: {
    success: "text-success",
    warning: "text-warning",
    info: "text-info",
    destructive: "text-destructive",
    outline: "text-muted-foreground",
    secondary: "text-muted-foreground",
    default: "text-primary",
    accent: "text-highlight",
  },
  background: {
    success: "bg-success/10",
    warning: "bg-warning/10",
    info: "bg-info/10",
    destructive: "bg-destructive/10",
    outline: "bg-muted/10",
    secondary: "bg-muted/10",
    default: "bg-primary/10",
    accent: "bg-highlight/10",
  },
};

/**
 * The orders page's summary row (spec 027 FR-234, FR-242).
 *
 * A TALL REVENUE CARD beside a 2 × 2 grid of the four status counts, matching
 * the drawing of 2026-09-12.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THESE COUNT ORDERS, NOT TICKETS.
 *
 * A ticket type's sold breakdown splits the SAME four statuses by UNITS — a
 * three-ticket order is one row here and three units there. The label says
 * "orders" for that reason and must keep saying it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE PAID CARD AND THE REVENUE CARD DISAGREE, AND BOTH ARE RIGHT (SC-029).
 *
 * A free registration is an order that SETTLED, so it is counted under PAID and
 * it appears in the list below; excluding it would make the card disagree with
 * the rows it sits above. It moved no money, so it is excluded from both
 * revenue figures. An event may truthfully report 48 paid orders and revenue
 * drawn from 42.
 *
 * A change that made the two agree would have to break one of them. That is why
 * `settled_orders` is rendered beneath the money rather than hidden: it is the
 * count the revenue is actually over, and showing it is what lets someone
 * reconcile the gap instead of filing a bug.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * EACH COUNT CARD IS ALSO A FILTER. That is why the counts themselves ignore the
 * status filter (FR-234): if selecting one narrowed them, the other three would
 * read zero and an operator could no longer see what they would switch to.
 *
 * THE REVENUE CARD IS NOT A FILTER and does not link anywhere. It respects every
 * filter INCLUDING status, so selecting PENDING correctly shows Rp0 — those
 * orders exist and none of them has paid.
 */
export function OrderStatusCards({
  summary,
  basePath,
  activeStatus,
}: {
  summary: OrderListSummary;
  /** `/admin/orders` or `/super-admin/orders`. */
  basePath: string;
  /** The status the list is currently filtered to, if any. */
  activeStatus?: string;
}) {
  return (
    /*
      The revenue card leads and spans both rows on a wide screen; below `sm`
      everything stacks to one column with revenue still first, because it is the
      figure that appears nowhere else on the page.
    */
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <Card className="lg:row-span-2">
        <CardContent className="flex h-full flex-col justify-around gap-4">
          {/*
            STACKED WITH A RULE BETWEEN THEM, not side by side. Two currency
            figures in a row collide at ~400px, and the label is what makes each
            one mean something — so the label must never be the part that wraps
            away.
          */}
          <div>
            <p className="text-sm text-muted-foreground">Total Gross</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {formatCurrency(summary.gross_revenue)}
            </p>
          </div>

          <hr className="border-border" />

          <div>
            <p className="text-sm text-muted-foreground">Total Net</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {formatCurrency(summary.net_revenue)}
            </p>
          </div>
        </CardContent>
      </Card>

      {summary.statuses.map((bucket) => {
        const current = bucket.status === activeStatus;
        // Colour and shape from the ONE module that owns them (FR-254), so the
        // card and the list's badge cannot disagree about what PAID looks like.
        const { variant, Icon } = statusVisual(bucket.status);
        return (
          <Card
            key={bucket.status}
            className={cn(current && "ring-2 ring-primary")}
          >
            <CardContent>
              <Link
                href={
                  current
                    ? basePath
                    : `${basePath}?status=${encodeURIComponent(bucket.status)}`
                }
                aria-current={current ? "true" : undefined}
                className="block"
              >
                {/*
                  SEMIBOLD, because this is the card's heading and is read before
                  the number. Muted and light, it read as a caption to the figure
                  rather than as its label.

                  The status WORD stays. Colour is a second channel and the icon
                  a third; neither replaces the text (FR-244, FR-254).
                */}
                <p className="flex items-center gap-1.5 text-sm font-semibold">
                  <span
                    className={cn(
                      "inline-flex p-1 rounded-full",
                      ICON_COLOUR.background[variant],
                    )}
                  >
                    <Icon
                      aria-hidden
                      className={cn("size-4", ICON_COLOUR.text[variant])}
                    />
                  </span>
                  {bucket.status}
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {bucket.total}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {bucket.total === 1 ? "order" : "orders"}
                </p>
              </Link>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
