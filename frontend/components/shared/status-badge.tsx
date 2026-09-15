import {
  Ban,
  CircleCheck,
  CircleDashed,
  Clock,
  Flag,
  Globe,
  PencilLine,
  TimerOff,
  type LucideIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";

/**
 * Every status chip on the orders, attendees and events lists (spec 027 FR-244).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE MODULE, BECAUSE THREE SURFACES RENDERING FOUR STATUSES WILL DRIFT.
 *
 * Before this existed all three wrote `<Badge variant="secondary">{status}</Badge>`,
 * so every state looked identical and the colour carried nothing. The fix is not
 * "give each surface a palette" — it is to have exactly one place that answers
 * "what colour is this status", so the badge on the row a person clicked matches
 * the badge on the page it took them to.
 *
 * A surface that hand-rolls a `<Badge variant=…>` for a status re-opens the
 * drift this file closes.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE COLOURS MEAN SOMETHING. THEY ARE NOT ASSIGNED FOR CONTRAST.
 *
 *   green  settled                 PAID, USED, PUBLISHED
 *   amber  waiting on someone      PENDING
 *          ...and a ticket WITHDRAWN   REVOKED
 *   blue   settled, not yet spent  COMPLETED
 *   grey   lapsed on its own       EXPIRED, DRAFT
 *          ...and a ticket NOBODY HAS ARRIVED ON   ACTIVE
 *   red    stopped deliberately    CANCELLED
 *
 * ── THE TICKET ROW WAS RECOLOURED ON 2026-09-14 (spec 027 FR-273) ──
 * `ACTIVE` left blue for grey and `REVOKED` left red for amber, to match design
 * node 2460-1445. Orders and events kept every colour they had.
 *
 * SO GREY AND AMBER EACH CARRY TWO MEANINGS NOW, across families. That is
 * tolerable only because no surface renders both vocabularies at once — an order
 * list shows order statuses, the Attendance Overview shows ticket statuses. **A
 * surface that ever showed both would need FR-273 reconsidered**, and this is
 * the paragraph to find when one appears.
 *
 * `EXPIRED` AND `CANCELLED` MUST NEVER MATCH. One lapsed on a timer and is
 * recoverable by asking the buyer to rebook; the other was somebody's decision.
 * An operator working a list of failed orders acts differently on each, and the
 * colour is what separates them before the word is read. A future tidy-up that
 * folds "the two failure states" into one variant is the specific regression
 * this paragraph exists to prevent.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * COLOUR IS NEVER THE ONLY CARRIER. Every badge keeps its word, so the mapping
 * is a second channel rather than the channel — which is what makes it safe for
 * a reader who cannot separate the amber from the green.
 *
 * A SERVER COMPONENT. It renders a `<Badge>` from a string and holds no state;
 * the tables that use it are client components for their own reasons.
 */
export type StatusVariant =
  | "success"
  | "warning"
  | "info"
  | "destructive"
  | "outline"
  | "secondary"
  | "default"
  | "accent";

/** What a status looks like: its colour, the shape carrying the same, and — where
 * the stored name is not what an operator should read — the words. */
export type StatusVisual = {
  variant: StatusVariant;
  Icon: LucideIcon;
  /**
   * What this status is CALLED on screen, when that differs from its stored
   * name. Absent means the stored name is already the right word.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THIS FIELD EXISTS BECAUSE THE SCREEN WAS CONTRADICTING ITSELF.
   *
   * `StatusBadge` rendered the raw status as its own child, so a row read
   * `USED`, while `attendee-admission-cards.tsx` held a SECOND label map of its
   * own and the card above that row read "Admitted". Two label sets in two
   * files, disagreeing about the same tickets on the same screen. Nobody decided
   * that; it is what two maps produce.
   *
   * The words live here for the reason this file's header already gives: a
   * surface that hand-rolls status rendering re-opens the drift this module
   * closes, and a label is status rendering.
   * ───────────────────────────────────────────────────────────────────────────
   */
  label?: string;
};

const VISUALS: Record<string, StatusVisual> = {
  // Orders (`order_statuses`).
  PAID: { variant: "success", Icon: CircleCheck },
  PENDING: { variant: "warning", Icon: Clock },
  EXPIRED: { variant: "outline", Icon: TimerOff },
  CANCELLED: { variant: "destructive", Icon: Ban },

  // Tickets (`master_ticket_status`) — the Attendance Overview's admission state.
  //
  // THE STORED NAMES STAY `USED` / `ACTIVE` / `REVOKED` (spec 027 FR-260). Only
  // the words change: the wire carries the master name, the status filter's URL
  // value is the master name, and a migration inventing a status to match the
  // design's fourth badge would have made the seeded ids a lie.
  USED: { variant: "success", Icon: CircleCheck, label: "Checked In" },
  // A CLOCK, not a ticket: the card beside this badge says "Remaining to
  // arrive", and waiting is what the icon has to show (FR-273).
  ACTIVE: { variant: "outline", Icon: Clock, label: "Not Checked In" },
  REVOKED: { variant: "warning", Icon: Ban, label: "Revoked" },

  // Events (`events.status`).
  PUBLISHED: { variant: "success", Icon: Globe },
  DRAFT: { variant: "outline", Icon: PencilLine },
  COMPLETED: { variant: "info", Icon: Flag },
};

/** The neutral pair, for a status this module has never heard of. */
const UNKNOWN: StatusVisual = { variant: "secondary", Icon: CircleDashed };

/**
 * What colour and what shape a status wears (spec 027 FR-244, FR-254).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EXPORTED SO NOTHING OUTSIDE THIS FILE HAS TO GUESS.
 *
 * The map was private until 2026-09-12 and only `StatusBadge` could read it. The
 * moment a second surface wanted the same colour — the orders summary cards,
 * colouring an icon — it would have had to restate the mapping, which is exactly
 * the drift FR-244 exists to close.
 *
 * THE ICON IS A THIRD CHANNEL, NOT A SECOND COPY OF THE COLOUR. `EXPIRED` and
 * `CANCELLED` differ in SHAPE as well as hue, because one lapsed on a timer and
 * is recoverable while the other was somebody's decision — and a reader who
 * cannot separate grey from red still has to be able to tell them apart.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function statusVisual(status: string | null | undefined): StatusVisual {
  if (!status) return UNKNOWN;
  return VISUALS[status] ?? UNKNOWN;
}

/**
 * ═════════════════════════════════════════════════════════════════════════════
 * A FEE'S SCOPE AND TYPE ARE CLASSIFICATIONS, NOT STATES (spec 027 FR-258).
 *
 * They live in this module so one place owns every badge colour, and they take a
 * DIFFERENT VOCABULARY from the statuses above on purpose. That palette is
 * semantic — green is settled, red is stopped deliberately — so colouring
 * `GLOBAL` green would say it is the good one, and `PERCENT` amber would say it
 * is waiting for something.
 *
 * These read as categories instead: the platform's own versus this event's, and
 * one calculation versus the other. Neither borrows a meaning it cannot support.
 *
 * They were INVISIBLE before this: scope rendered `secondary` against `outline`
 * — two greys — and both fee types rendered `outline`, which is the same chip
 * twice. The scope distinction is what FR-228's whole two-scope model rests on.
 * ═════════════════════════════════════════════════════════════════════════════
 */
const FEE_SCOPE: Record<string, StatusVariant> = {
  // Solid brand: it belongs to the platform and reaches every event.
  GLOBAL: "default",
  // Outlined: this event's own, and the only kind an Admin may remove.
  EVENT: "outline",
};

const FEE_TYPE: Record<string, StatusVariant> = {
  PERCENT: "accent",
  FIXED: "secondary",
};

export function feeScopeVariant(scope: string): StatusVariant {
  return FEE_SCOPE[scope] ?? "secondary";
}

export function feeTypeVariant(feeType: string): StatusVariant {
  return FEE_TYPE[feeType] ?? "secondary";
}

export function StatusBadge({
  status,
  /**
   * What to render when `status` is null — an attendee holding no ticket, whose
   * order never settled (FR-235).
   *
   * THERE IS NO DEFAULT STATUS AND NONE MAY BE INVENTED. An empty cell reads as
   * missing data and a defaulted name would present a lapsed booking as an
   * expected guest, so the caller must say what absence looks like in words.
   */
  emptyLabel,
}: {
  status: string | null | undefined;
  emptyLabel?: string;
}) {
  if (!status) {
    return emptyLabel ? (
      <span className="text-xs text-muted-foreground">{emptyLabel}</span>
    ) : null;
  }

  /*
    A status this file does not know renders NEUTRAL rather than picking a
    colour, and rather than throwing.

    The statuses come from seeded master tables, so a new one arrives in the
    database before it arrives here (FR-010 makes the same point for the sold
    breakdown). Guessing would be worse than admitting: an unknown state coloured
    green is a lie, and a crash would take the whole list down over a chip.
  */
  const visual = statusVisual(status);
  // The label where this module has one, the stored name otherwise. An unknown
  // status therefore still renders its own name rather than nothing.
  return <Badge variant={visual.variant}>{visual.label ?? status}</Badge>;
}

/**
 * What a status is CALLED, for a surface that renders words without a badge.
 *
 * The summary cards are the caller this exists for: they label a count rather
 * than chipping a row, and before FR-260 they kept a private label map that
 * disagreed with the badges beside them.
 */
export function statusLabel(status: string | null | undefined): string {
  if (!status) return "";
  return VISUALS[status]?.label ?? status;
}
