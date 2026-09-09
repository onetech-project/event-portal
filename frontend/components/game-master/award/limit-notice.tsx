import { StatusAlert } from "@/components/ui/feedback";

/**
 * "This booth has already awarded this ticket" — and NOT "Invalid Ticket".
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE DISTINCTION IS THE WHOLE COMPONENT (FR-100).
 *
 * A spent allowance and an unrecognised code are two different facts and an
 * operator acts on them differently. Told the ticket is invalid, they send a
 * legitimate visitor away, and the visitor has no way to argue. Told the
 * allowance is spent, they explain the rule and the visitor moves on to the
 * next booth — which is the outcome the rule is for.
 *
 * So this is deliberately NOT an error tone, and deliberately names the booth
 * and the number. "Refused" alone leaves the operator with nothing to say.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A server component: it renders the message the API already wrote and holds no
 * state of its own.
 */
export function LimitNotice({
  message,
  boothName,
  maxPerTicket,
  alreadyAwarded,
}: Readonly<{
  /** The API's own words, which name the booth and the limit. */
  message?: string;
  boothName: string;
  /** null is unlimited, in which case this notice should never be shown. */
  maxPerTicket: number | null;
  alreadyAwarded: number;
}>) {
  return (
    <StatusAlert tone="info">
      <span className="font-medium">This ticket is valid.</span>{" "}
      {message ?? fallback(boothName, maxPerTicket, alreadyAwarded)}
    </StatusAlert>
  );
}

/**
 * What to say when the API gave no message.
 *
 * Reachable if the refusal arrives as a bare status, and it must still name the
 * booth and the number rather than degrading to "refused" — the sentence an
 * operator repeats is the point of this component.
 */
function fallback(
  boothName: string,
  maxPerTicket: number | null,
  alreadyAwarded: number,
): string {
  if (maxPerTicket === null) {
    return `${boothName} cannot award it again right now.`;
  }
  if (maxPerTicket === 1) {
    return `${boothName} has already awarded it. Each ticket may be awarded once here.`;
  }
  return `${boothName} has already awarded it ${alreadyAwarded} times, which is its limit of ${maxPerTicket}.`;
}
