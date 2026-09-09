import { redirect } from "next/navigation";

import { TransactionForm } from "@/components/tenant/transaction/transaction-form";
import { adminFetch, API_CODES, ApiError } from "@/lib/server/api";
import type { TicketScan } from "@/types/points/tenant";

/**
 * Completing a sale against a scanned ticket.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE CODE IS A PATH SEGMENT, NOT A QUERY PARAMETER (FR-145).
 *
 * It carries the ticket CODE — the value the QR encodes and the scan decoded —
 * rather than a database id, so the address can be produced by a scan alone and
 * there is only ever one identifier for one ticket.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The scan is resolved HERE because it is a read, and a read renders its page
 * (Principle X). FR-078 is enforced by never producing this markup: a code that
 * resolves to nothing returns to the scanner rather than rendering a form over
 * a ticket that does not exist.
 */
export default async function TenantTicketPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code: raw } = await params;
  const code = decodeURIComponent(raw).trim();
  if (code === "") redirect("/tenant/scan");

  // `redirect` throws a control-flow signal the framework catches, so it must
  // not be issued from inside this try — a catch here would swallow it and the
  // page would render half a form.
  let scan: TicketScan | null = null;
  /*
   * Why the refusal's KIND is carried back and not just the fact of it.
   *
   * Spec 027 makes admission the precondition for earning anything, so a real
   * ticket whose holder has not passed the gate now fails this lookup too. It
   * is not "not recognised": the visitor is standing right there with a valid
   * ticket, and the only useful thing to tell the operator is to send them to
   * the entrance. Collapsing it into `?invalid=` would have a cashier turn a
   * paying customer away.
   */
  let notAdmitted = false;
  try {
    scan = await adminFetch<TicketScan>(
      `/tenant/scan/${encodeURIComponent(code)}`,
    );
  } catch (error) {
    scan = null;
    notAdmitted =
      error instanceof ApiError && error.code === API_CODES.ticketNotAdmitted;
  }

  if (!scan) {
    const reason = notAdmitted ? "notAdmitted" : "invalid";
    redirect(`/tenant/scan?${reason}=${encodeURIComponent(code)}`);
  }

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-5">
      <TransactionForm scan={scan} />
    </main>
  );
}
