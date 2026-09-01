import { Badge } from "@/components/ui/badge";
import { CardTitle } from "@/components/ui/card";
import type { SlotGroup } from "@/components/visitor/order/slot-groups";

/**
 * The card's heading.
 *
 * It WRAPS rather than ellipsizing. A single clipped line lost the tail of a
 * long bundle or ticket-type name — and with it the badge that trails behind it,
 * which is what tells two cards apart — so the heading was offered as a tooltip
 * whenever it was actually clipped. Showing the whole name instead removes the
 * problem rather than annotating it: there is nothing hidden, so there is
 * nothing to reveal, and no card heading becomes a tab stop on the way to the
 * fields.
 *
 * A server component: it renders text and a badge and holds no state. It was a
 * client island only for the truncation measurement that is now gone.
 */
export function GroupTitle({ group }: { group: SlotGroup }) {
  // A bundle card badges its ticket count; a pre-010 bundle slot renders solo
  // and badges its package name instead (see SlotGroup.packageBadge). The two
  // are mutually exclusive, so one badge covers both.
  const badge = group.isBundle
    ? `${group.ticketCount} ${group.ticketCount === 1 ? "ticket" : "tickets"}`
    : group.packageBadge;

  return (
    <CardTitle
      // data-slot is what [data-slot="card-title"] styling and queries key off.
      data-slot="card-title"
      // flex-1 so the heading fills the width its header leaves it. Without it
      // the CardTitle is only as wide as its text, so `ml-auto` would pin the
      // badge to the end of the NAME rather than to the edge of the card — a
      // different place on every card, which is the opposite of what a
      // right-aligned badge is for.
      className="flex flex-1 flex-wrap gap-1 items-center gap-y-1 text-lg font-bold lg:w-full"
    >
      {/* min-w-0 with wrap-break-word so a bundle named as one unbroken token wraps
          inside the card rather than pushing past its edge — a flex item will
          not otherwise shrink below its own content. */}
      <span className="min-w-0 wrap-break-word">{group.title}</span>
      {badge !== null ? (
        <Badge className="ml-auto shrink-0 rounded bg-brand-surface px-2 py-0.5 text-xs font-medium text-brand">
          {badge}
        </Badge>
      ) : null}
    </CardTitle>
  );
}
