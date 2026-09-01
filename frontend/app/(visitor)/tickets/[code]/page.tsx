import Link from "next/link";

import { Card, CardContent } from "@/components/ui/card";
import { PageHeading, StatusAlert } from "@/components/ui/feedback";
import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type { PublicTicket } from "@/types/ticket/ticket";

const STATUS_LABELS: Record<
  string,
  { label: string; tone: "success" | "info" | "error" }
> = {
  ACTIVE: { label: "Valid", tone: "success" },
  USED: { label: "Already used", tone: "info" },
  REVOKED: { label: "Not valid", tone: "error" },
};

/**
 * A server component (frontend-architecture-refactor FR-023, FR-005a).
 *
 * A one-shot read with nothing interactive on the page: the code is in the
 * address, the answer is fetched once, and there is nothing to refetch without
 * navigating. So there is no client hook and no loading state — the verdict is
 * in the first paint.
 *
 * That matters more here than the rule alone suggests. This screen is read at a
 * gate, often on a phone with poor signal, and the old version showed
 * "Checking ticket…" until a round trip from the browser completed.
 *
 * A code that matches nothing is **not** a dead end and is deliberately outside
 * FR-026c: this address is reached by *entering a code*, so "no ticket with that
 * code" is an answer to a query rather than a broken link. It stays an inline
 * result inside a 200, and raising a 404 here would be wrong — the page exists
 * and did its job.
 */
export default async function TicketPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const result = await lookup(code);

  return (
    <main className="mx-auto w-full max-w-md flex-1 px-6 py-10">
      <PageHeading title="Ticket status" />

      {"error" in result ? (
        <StatusAlert>{result.error}</StatusAlert>
      ) : (
        <Card>
          <CardContent className="space-y-4">
            <p className="font-mono text-lg tracking-widest">
              {result.ticket.ticket_code}
            </p>

            <StatusAlert
              tone={STATUS_LABELS[result.ticket.status]?.tone ?? "info"}
            >
              {STATUS_LABELS[result.ticket.status]?.label ??
                result.ticket.status}
            </StatusAlert>

            <dl className="space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Event</dt>
                <dd className="font-medium">{result.ticket.event_name}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Attendee</dt>
                <dd className="font-medium">{result.ticket.attendee_name}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>
      )}

      <p className="mt-6 text-sm">
        <Link href="/tickets" className="underline">
          Check another ticket
        </Link>
      </p>
    </main>
  );
}

/**
 * The ticket, or why it could not be shown.
 *
 * The rate-limit wording is this page's own: the endpoint is throttled so that
 * guessing ticket codes is impractical, and "too many lookups" tells the holder
 * to wait, where the API's sentence describes a limit they never asked about.
 */
async function lookup(
  code: string,
): Promise<{ ticket: PublicTicket } | { error: string }> {
  try {
    return {
      ticket: await apiFetch<PublicTicket>(
        `/tickets/${encodeURIComponent(code)}`,
      ),
    };
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        error:
          error.code === API_CODES.rateLimited
            ? "Too many lookups. Please wait a moment and try again."
            : error.message,
      };
    }
    return { error: "We could not check that ticket. Please try again." };
  }
}
