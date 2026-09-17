import { type NextRequest } from "next/server";

import { apiFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { PublicBoard } from "@/types/points/visitor";

/**
 * The public leaderboard's refetch path (spec 029 FR-004).
 *
 * Read-only and fixed to one upstream path per event, like every read route: it
 * forwards a GET and can be pointed at nothing else. The board it returns names
 * nobody — no email, no real name — so there is nothing here to guard.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  return proxyRead(() =>
    apiFetch<PublicBoard>(`/leaderboard/${encodeURIComponent(eventId)}`, {
      signal: request.signal,
    }),
  );
}
