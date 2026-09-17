import { redirect } from "next/navigation";

import { AwardPanel } from "@/components/game-master/award/award-panel";
import { adminFetch } from "@/lib/server/api";
import {
  refusalFromScanError,
  type ScanRefusal,
} from "@/lib/server/scan-refusal";
import { refusalAddress } from "@/lib/ticket/scan-refusal";
import type { BoothScan } from "@/types/points/booth";

/**
 * Granting a booth's award against a scanned ticket.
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
export default async function GameMasterTicketPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code: raw } = await params;
  const code = decodeURIComponent(raw).trim();
  if (code === "") redirect("/game-master");

  // `redirect` throws a control-flow signal the framework catches, so it must
  // not be issued from inside this try — a catch here would swallow it and the
  // page would render half a form.
  let scan: BoothScan | null = null;
  /*
   * Why the refusal's KIND is carried back and not just the fact of it.
   *
   * Spec 027 makes admission the precondition for earning anything, so a real
   * ticket whose holder has not passed the gate fails this lookup too — and
   * spec 028 FR-275 adds a leaderboard window that nobody can earn outside. None
   * of those is "not recognised": the visitor is standing right there with a
   * valid ticket, and the operator needs to be told what actually stands in the
   * way. Collapsing them would have a cashier turn a paying customer away.
   *
   * The address is built by `refusalAddress`, so every refusal carries the `t`
   * that lets the scanner re-arm its ignore interval (FR-274).
   */
  let refusal: ScanRefusal | null = null;
  try {
    scan = await adminFetch<BoothScan>(
      `/game-master/scan/${encodeURIComponent(code)}`,
    );
  } catch (error) {
    scan = null;
    refusal = refusalFromScanError(error);
    // Not a refusal: a fault, or one this does not name. Rethrown to the
    // workspace's error boundary rather than told as "not recognised" (spec 026
    // FR-019b). A throw, not a redirect, so being inside the catch is fine.
    if (!refusal) throw error;
  }

  if (!scan) {
    const { reason, from, until } = refusal ?? {
      reason: "not_found" as const,
      from: null,
      until: null,
    };
    redirect(refusalAddress("/game-master", reason, code, { from, until }));
  }

  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-5">
      <AwardPanel scan={scan} />
    </main>
  );
}
