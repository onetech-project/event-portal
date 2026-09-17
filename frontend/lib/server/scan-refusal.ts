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
 * (spec 027 FR-078, FR-170; spec 028 FR-275, research Decision 28), or `null`
 * when the failure is not a refusal at all.
 *
 * Shared by the till's, the booth's and the gate's ticket pages, which ask the
 * same question of three endpoints and must refuse in the same words.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * `null` MEANS RETHROW (spec 026 FR-019b, 2026-09-17).
 *
 * Every failure this did not recognise used to read as "not recognised", which
 * told an operator a real ticket did not exist when the server had merely
 * failed — or when their own session had ended. The gap was left open only
 * because the operator workspaces had no error boundary to rethrow to. Each now
 * has one, so a server fault, a transport failure or a refusal this does not
 * name goes there, and the page says it could not load rather than that the
 * ticket is bad.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function refusalFromScanError(error: unknown): ScanRefusal | null {
  if (!(error instanceof ApiError)) return null;

  // An unknown code, or another event's ticket — deliberately the same answer
  // (FR-142).
  if (error.code === API_CODES.notFound) {
    return { reason: "not_found", from: null, until: null };
  }

  // The OPERATOR is signed out, not the ticket refused.
  if (error.code === API_CODES.unauthorized) {
    return { reason: "signed_out", from: null, until: null };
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

  return null;
}
