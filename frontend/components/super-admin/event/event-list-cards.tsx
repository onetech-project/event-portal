import { Card, CardContent } from "@/components/ui/card";

/**
 * The event list's summary cards (spec 027 FR-233).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * EVERY COUNT COMES FROM THE STORED `events.status`, AND NOTHING DERIVES ONE
 * FROM A DATE.
 *
 * The only statuses that exist are DRAFT, PUBLISHED and COMPLETED. "Ended"
 * means COMPLETED — an event whose `end_date` has passed while its status still
 * reads PUBLISHED is NOT ended for this purpose, because nobody has marked it
 * so. Counting by date would quietly disagree with the Status column two
 * columns to the left, and the card would be the one people believed.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function EventListCards({
  total,
  published,
  draft,
  completed,
}: {
  total: number;
  published: number;
  draft: number;
  completed: number;
}) {
  const cards = [
    { label: "All events", value: total },
    { label: "Published", value: published },
    { label: "Draft", value: draft },
    { label: "Ended", value: completed },
  ];

  return (
    <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((card) => (
        <Card key={card.label}>
          <CardContent className="pt-6">
            <p className="text-sm text-muted-foreground">{card.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">
              {card.value}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
