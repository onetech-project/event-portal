"use server";

import { adminFetch } from "@/lib/server/api";
import type { GateTicket } from "@/types/gate/admission";

/**
 * Reads a ticket's status for the gate keeper's screen (FR-151).
 *
 * A READ, so it is called from the page that renders it rather than from an
 * action (Principle X). It is a server function only because the credential
 * lives in a cookie the browser cannot send to the API itself.
 *
 * The EVENT is not a parameter — it comes from the credential on the API side,
 * which is what makes another event's ticket unaddressable from here.
 */
export async function readGateTicket(code: string): Promise<GateTicket> {
  return adminFetch<GateTicket>(
    `/gate-keeper/tickets/${encodeURIComponent(code.trim())}`,
  );
}
