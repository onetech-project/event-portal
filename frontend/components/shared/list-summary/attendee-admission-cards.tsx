import { Ticket, type LucideIcon } from "lucide-react";

import {
  statusVisual,
  type StatusVariant,
} from "@/components/shared/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { AttendeeListSummary } from "@/types/order/order";

/**
 * The Attendance Overview's four cards (spec 027 FR-260, FR-273, design node
 * 2460-1445).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ICON AND THE COLOUR COME FROM `status-badge.tsx`, NOT FROM A MAP HERE.
 *
 * This file has held a second copy of the status vocabulary TWICE, and both
 * times it drifted from the badges in the table below.
 *
 *   - It held `ADMISSION_LABELS` ("Admitted" / "Not yet admitted") while the
 *     badges rendered the raw stored names, so one screen described the same
 *     tickets two ways. FR-260 deleted it.
 *   - It then held an `ICONS` record, which FR-273 would have had to recolour
 *     in parallel with the module — the same drift one step further along.
 *
 * `statusVisual()` answers all three questions — variant, icon, label — so the
 * card and the badge cannot disagree. A third copy here is the regression this
 * comment exists to prevent, and SC-043 is the assertion that catches it.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The design draws THREE cards. Revoked is the fourth, added because the status
 * is a real one an operator can encounter — and it reads 0 on every event today,
 * since the product has no path that revokes a ticket.
 *
 * The row renders unconditionally, zeros and all (FR-255): an absent summary
 * used to remove it entirely, which read as a page that had lost a feature.
 */

/** What each card says beneath its figure. */
const CAPTIONS: Record<string, string> = {
  USED: "Attendees currently on-site",
  ACTIVE: "Remaining to arrive",
  REVOKED: "Tickets withdrawn",
};

/**
 * The order the cards appear in, fixed here rather than taken from the API.
 *
 * The API zero-fills from the master list, so every status arrives — but its
 * order is the master table's, and a card row that reshuffled itself when a seed
 * changed would be a layout nobody chose.
 */
const ORDER = ["USED", "ACTIVE", "REVOKED"] as const;

/**
 * The tile behind each icon, tinted with that status's own colour.
 *
 * A LOOKUP RATHER THAN AN INTERPOLATED CLASS. Tailwind compiles the class names
 * it can see in the source, so `bg-${variant}/10` produces no CSS at all and the
 * tile renders transparent — which reads as a design mistake rather than as a
 * missing class, and passes every test that only checks the icon is present.
 */
const TILE: Record<StatusVariant, string> = {
  success: "bg-success/10 text-success border border-success/20",
  warning: "bg-warning/10 text-warning border border-warning/20",
  info: "bg-info/10 text-info border border-info/20",
  destructive:
    "bg-destructive/10 text-destructive border border-destructive/20",
  outline: "bg-muted text-muted-foreground border border-border",
  secondary: "bg-muted text-muted-foreground border border-border",
  default: "bg-muted text-muted-foreground border border-border",
  accent: "bg-accent text-accent-foreground border border-accent/20",
};

export function AttendeeAdmissionCards({
  summary,
}: {
  summary: AttendeeListSummary;
}) {
  const byStatus = new Map(summary.statuses.map((b) => [b.status, b.total]));

  return (
    // `data-slot` names the REGION, not a style. The cards and the rows beneath
    // them use the same words for the same statuses (FR-260), so "Checked In"
    // appears both here and on every admitted row — a test reaching for the card
    // by its text alone matches a badge too.
    <div
      data-slot="attendance-summary"
      className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
    >
      {/*
        TOTAL TICKETS IS NOT A STATUS, so its icon and colour are chosen here
        rather than resolved: there is no status called "every ticket".

        IT IS ALSO THE ONE TILE WHOSE COLOUR CARRIES NO MEANING (FR-273).
        `destructive` reads "stopped deliberately" everywhere else, and it is
        free for this only because REVOKED vacated red. The event's own brand
        colour was the alternative and was declined — a brand can come to
        resemble the status beside it, which is why the status palette is
        event-independent at all.
      */}
      <StatCard
        stat="TOTAL"
        Icon={Ticket}
        tile={TILE.destructive}
        title="Total Tickets"
        value={summary.ticket_holders}
        caption="Registered attendees"
      />
      {ORDER.map((status) => {
        const visual = statusVisual(status);
        return (
          <StatCard
            key={status}
            stat={status}
            Icon={visual.Icon}
            tile={TILE[visual.variant]}
            title={visual.label ?? status}
            value={byStatus.get(status) ?? 0}
            caption={CAPTIONS[status] ?? ""}
          />
        );
      })}
    </div>
  );
}

function StatCard({
  stat,
  Icon,
  tile,
  title,
  value,
  caption,
}: {
  /**
   * The STORED status this card counts, or "TOTAL".
   *
   * A stable hook for the surfaces that assert on one card. The displayed titles
   * cannot serve: "Checked In" is a substring of "Not Checked In", so a text
   * filter matches two cards and a strict locator fails on the wrong thing.
   */
  stat: string;
  Icon: LucideIcon;
  tile: string;
  title: string;
  value: number;
  caption: string;
}) {
  return (
    <Card data-stat={stat}>
      <CardContent>
        <div className="flex items-center gap-3">
          {/*
            `data-slot` names the TILE. Its colour is the assertion SC-043 makes,
            and the caption below carries `text-muted-foreground` too — so a
            selector reaching for the colour alone matches two elements in a card
            whose status is muted.
          */}
          <span
            data-slot="stat-icon"
            className={cn(
              "flex size-10 items-center justify-center rounded-md",
              tile,
            )}
          >
            <Icon className="size-5" aria-hidden />
          </span>
          <p className="text-sm font-medium">{title}</p>
        </div>
        <p className="mt-4 text-3xl font-semibold tabular-nums">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{caption}</p>
      </CardContent>
    </Card>
  );
}
