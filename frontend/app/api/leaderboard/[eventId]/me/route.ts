import { type NextRequest } from "next/server";

import { API_CODES, apiFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import { readVisitorToken } from "@/lib/server/visitor";
import type { VisitorStanding } from "@/types/points/visitor";

/**
 * The recognised visitor's own standing, refetched (spec 029 FR-022–FR-030).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE TOKEN IS READ HERE, SERVER-SIDE, AND NEVER REACHES THE PAGE.
 *
 * It lives in an HttpOnly cookie, so the browser can ask for this route but
 * cannot forward the credential itself (Principle X, XII). No cookie means the
 * visitor has not identified themselves on this device: answered 401 WITHOUT
 * calling the API, because there is nothing to ask it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const visitorToken = await readVisitorToken(eventId);
  if (visitorToken === null) {
    return Response.json(
      { code: API_CODES.visitorTokenInvalid, message: "Not identified." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  return proxyRead(() =>
    apiFetch<VisitorStanding>(
      `/leaderboard/${encodeURIComponent(eventId)}/me`,
      {
        signal: request.signal,
        visitorToken,
      },
    ),
  );
}
