import { type NextRequest } from "next/server";

import { openAdminStream } from "@/lib/server/api";
import { proxyStream } from "@/lib/server/stream-route";

/**
 * The browser's door to the live leaderboard (spec 027 FR-176).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A PROXY, BECAUSE THE BROWSER CANNOT REACH THE API AND MUST NOT HOLD THE TOKEN.
 *
 * Staff sessions live in an HTTP-only cookie that JavaScript cannot read, and
 * the API is a different origin. `EventSource` cannot set an Authorization
 * header in any case. So the browser opens a SAME-ORIGIN stream here, this
 * handler reads the session server-side, and the bearer token never leaves the
 * server — the same arrangement every other admin read already uses, only held
 * open.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It does NOT use `proxyRead` like the other admin routes: that helper awaits a
 * JSON body, which for a stream means waiting for it to end. `proxyStream`
 * pipes the upstream body through untouched instead, and is shared with the
 * Super Admin's per-event stream so the two cannot answer a refusal differently.
 *
 * NOTHING IS RENEWED HERE, AND NOTHING NEEDS TO BE (spec 030). An earlier draft
 * of that feature put `/api/admin/*` inside the gatekeeper's matcher so a spent
 * access credential could be exchanged before this ran. There is no second
 * credential now: the session's own credential lasts as long as the session,
 * and the API slides that end forward in the same statement that resolves it —
 * so simply reading here refreshes.
 *
 * This route is OUTSIDE the matcher again, and deliberately: its caller is
 * `EventSource`, which takes a redirect as a stream to reconnect to forever.
 * The 401 `proxyStream` answers with is the only answer it can act on.
 *
 * The API closes the stream when the sign-in itself ends — re-asked on every
 * heartbeat, which matters more with a sliding session than it did, since one
 * connection can now outlive many refreshes and nothing expires on a schedule.
 * `EventSource` then reconnects through here and takes that 401.
 */
export async function GET(request: NextRequest) {
  return proxyStream(() =>
    openAdminStream("/admin/leaderboard/stream", request.signal),
  );
}
