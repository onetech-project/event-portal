import { redirect } from "next/navigation";

import { AdmissionPanel } from "@/components/gate-keeper/admission-panel";
import { readGateTicket } from "@/services/gate/read-ticket";
import type { GateTicket } from "@/types/gate/admission";

/**
 * A scanned ticket's status, and the control that admits it (FR-151).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THIS PAGE ADMITS NOBODY.
 *
 * It resolves the ticket and renders what it found. The admission is a button
 * press on the panel below, and the separation is the point: a page that
 * admitted on load would let a refresh, a prefetch or a browser restoring a tab
 * admit a holder nobody scanned.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A code that resolves to nothing returns to the scanner. That refusal is the
 * API's and is deliberately indistinguishable from a ticket belonging to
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
  if (code === "") redirect("/gate-keeper/scan");

  // `redirect` throws a control-flow signal the framework catches, so it must
  // not be issued from inside this try — a catch here would swallow it.
  let ticket: GateTicket | null = null;
  try {
    ticket = await readGateTicket(code);
  } catch {
    ticket = null;
  }

  if (!ticket) {
    redirect(`/gate-keeper/scan?invalid=${encodeURIComponent(code)}`);
  }

  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-5">
      <AdmissionPanel ticket={ticket} />
    </main>
  );
}
