import { redirect } from "next/navigation";

import { AdmissionPanel } from "@/components/gate-keeper/admission-panel";
import {
  refusalFromScanError,
  type ScanRefusal,
} from "@/lib/server/scan-refusal";
import { type RefusalReason, refusalAddress } from "@/lib/ticket/scan-refusal";
import { readGateTicket } from "@/services/gate/read-ticket";
import type { GateRefusal, GateTicket } from "@/types/gate/admission";

/** The API's refusal, as the scanner's address names it. */
const REASON_FOR: Record<GateRefusal, RefusalReason> = {
  ALREADY_USED: "used",
  REVOKED: "revoked",
  NOT_YET_VALID: "not_yet_valid",
  EXPIRED: "expired",
};

/**
 * An ADMISSIBLE scanned ticket, and the control that admits it (FR-151).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS PAGE ADMITS NOBODY.
 *
 * It resolves the ticket and renders what it found. The admission is a press on
 * the panel below, and the separation is the point: a page that admitted on load
 * would let a refresh, a prefetch or a browser restoring a tab admit a holder
 * nobody scanned.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AND IT RENDERS ONLY A TICKET THAT CAN BE ADMITTED (spec 028 FR-151).
 *
 * It used to redirect only when the read THREW. A real ticket already used, or
 * revoked, or on the wrong day reads back a 200 — so the status panel rendered
 * for a visitor the gate could not let in, and every scan navigated whatever its
 * answer. Every refusal the read names now returns to the scanner with a notice
 * saying why: WHEN a used ticket was used, and WHICH window a wrong-date ticket
 * belongs to.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A code that resolves to nothing returns to the scanner too. That refusal is
 * the API's and is deliberately indistinguishable from a ticket belonging to
 * another event (FR-142) — confirming a code is real somewhere is exactly what
 * whoever presented it must not learn.
 */
export default async function GateKeeperTicketPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code: raw } = await params;
  const code = decodeURIComponent(raw).trim();
  if (code === "") redirect("/gate-keeper");

  // `redirect` throws a control-flow signal the framework catches, so it must
  // not be issued from inside this try — a catch here would swallow it.
  let ticket: GateTicket | null = null;
  let refusal: ScanRefusal | null = null;
  try {
    ticket = await readGateTicket(code);
  } catch (error) {
    ticket = null;
    // The same mapping the till and the booth use (spec 026 FR-019b). This
    // caught EVERYTHING before and called it "not recognised" — so a keeper
    // whose session had been ended was told a good ticket was bad. What is not
    // a refusal is rethrown to the workspace's error boundary.
    refusal = refusalFromScanError(error);
    if (!refusal) throw error;
  }

  if (!ticket) {
    const { reason, from, until } = refusal ?? {
      reason: "not_found" as const,
      from: null,
      until: null,
    };
    redirect(refusalAddress("/gate-keeper", reason, code, { from, until }));
  }

  if (ticket.refusal !== null) {
    redirect(
      refusalAddress("/gate-keeper", REASON_FOR[ticket.refusal], code, {
        // Omitted for a ticket admitted before the admission record existed:
        // it has no time, and the notice says so plainly rather than inventing one.
        at: ticket.used_at,
        from: ticket.admits_from,
        until: ticket.admits_until,
      }),
    );
  }

  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-5">
      <AdmissionPanel ticket={ticket} />
    </main>
  );
}
