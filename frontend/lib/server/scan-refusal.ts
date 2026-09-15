import { API_CODES, ApiError } from "@/lib/server/api";
import type { RefusalReason } from "@/lib/ticket/scan-refusal";

/** Why the till's or the booth's scan read refused a code, and the window it named. */
export type ScanRefusal = {
  reason: RefusalReason;
  from: string | null;
  until: string | null;
};

function instant(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Turns a failed operator scan read into the refusal its workspace home names
 * (spec 027 FR-078, FR-170; spec 028 FR-275, research Decision 28).
 *
 * Shared by the till's and the booth's ticket pages, which ask the same
 * question of two endpoints and must refuse in the same words.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ANY OTHER FAILURE STILL READS AS "NOT RECOGNISED", AND THAT IS A KNOWN GAP.
 *
 * The plan (trap 7) asked for an unexpected failure — a 500, a timeout — to be
 * rethrown to the workspace's error boundary rather than tell an operator a real
 * ticket does not exist. The operator workspaces have NO error boundary
 * (measured 2026-09-15: only `(super-admin)` and `(visitor)` carry one), so a
 * rethrow would put the framework's default error page in front of a cashier
 * mid-queue. Until a boundary exists, the old answer stands for everything this
 * does not recognise.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function refusalFromScanError(error: unknown): ScanRefusal {
  if (!(error instanceof ApiError)) {
    return { reason: "not_found", from: null, until: null };
  }

  if (
    error.code === API_CODES.leaderboardNotOpen ||
    error.code === API_CODES.leaderboardClosed
  ) {
    const window = (error.data ?? {}) as { from?: unknown; to?: unknown };
    return {
      reason:
        error.code === API_CODES.leaderboardNotOpen
          ? "leaderboard_not_open"
          : "leaderboard_closed",
      from: instant(window.from),
      until: instant(window.to),
    };
  }

  // Spec 027, FR-170: real, at this event, and not yet through the gate. Told
  // "not recognised" a cashier would turn a paying visitor away.
  if (error.code === API_CODES.ticketNotAdmitted) {
    return { reason: "not_admitted", from: null, until: null };
  }

  return { reason: "not_found", from: null, until: null };
}
