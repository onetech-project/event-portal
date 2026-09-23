import { type NextRequest } from "next/server";

import { openAdminStream } from "@/lib/server/api";
import { proxyStream } from "@/lib/server/stream-route";

/**
 * The browser's door to ONE event's live leaderboard, for a Super Admin.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE EVENT TRAVELS IN THE PATH, BECAUSE THE CREDENTIAL CARRIES NONE.
 *
 * The Admin's stream (`/api/admin/leaderboard/stream`) subscribes to the event
 * in the caller's session. A Super Admin's session is GLOBAL, so that route
 * would subscribe them to nothing — an open connection on which no frame ever
 * arrives. This one names the event instead, and the API answers 404 for one
 * that does not exist BEFORE it opens the stream, so an unknown id is a refusal
 * here rather than a quiet 200.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Everything else is the Admin route's arrangement, for the Admin route's
 * reasons (read them there): a same-origin proxy so the session cookie never
 * reaches the browser, OUTSIDE the gatekeeper's matcher because `EventSource`
 * cannot use a redirect, and the upstream body piped through by the same
 * `proxyStream` so the two routes cannot answer a refusal differently.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return proxyStream(() =>
    openAdminStream(
      `/super-admin/events/${encodeURIComponent(id)}/leaderboard/stream`,
      request.signal,
    ),
  );
}
