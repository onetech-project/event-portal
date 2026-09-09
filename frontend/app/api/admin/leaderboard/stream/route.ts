import { type NextRequest } from "next/server";

import { ApiError, openAdminStream } from "@/lib/server/api";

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
 * JSON body, which for a stream means waiting for it to end. The upstream body
 * is piped through untouched instead.
 */
export async function GET(request: NextRequest) {
  let upstream: Response;
  try {
    upstream = await openAdminStream(
      "/admin/leaderboard/stream",
      request.signal,
    );
  } catch (error) {
    // 401 rather than a redirect: the caller is EventSource, which follows no
    // redirect usefully and would reconnect against an HTML sign-in page
    // forever. Anything else is 503, so EventSource retries on its own
    // schedule instead of the page seeing an exception.
    const status = error instanceof ApiError ? error.status : 503;
    return new Response("stream unavailable", { status });
  }

  if (!upstream.ok || upstream.body === null) {
    return new Response("stream unavailable", { status: upstream.status });
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Next's own proxying buffers by default too; without this the frames
      // arrive in a batch when the stream ends, which for a stream is never.
      "X-Accel-Buffering": "no",
    },
  });
}
