/**
 * The one answer every staff stream route gives (spec 027 FR-176).
 *
 * Two handlers pipe a leaderboard stream to the browser — the event Admin's and
 * the Super Admin's — and they differ only in which upstream path they open.
 * Two copies of the status mapping below would be two chances for one of them
 * to launder a refusal into a 503, which `EventSource` retries forever against
 * a request that will never work.
 *
 * Server-only, and shaped like `proxyRead`: the caller supplies a CLOSURE that
 * opens its own upstream, never a path, an address or a credential. This helper
 * never sees where the stream is coming from.
 *
 * It does NOT use `proxyRead` itself: that helper awaits a JSON body, which for
 * a stream means waiting for it to end. The upstream body is piped through
 * untouched instead.
 */

import { ApiError } from "./api";

export async function proxyStream(
  open: () => Promise<Response>,
): Promise<Response> {
  let upstream: Response;
  try {
    upstream = await open();
  } catch (error) {
    // 401 rather than a redirect: the caller is EventSource, which follows no
    // redirect usefully and would reconnect against an HTML sign-in page
    // forever. Anything else is 503, so EventSource retries on its own
    // schedule instead of the page seeing an exception.
    const status = error instanceof ApiError ? error.status : 503;
    return new Response("stream unavailable", { status });
  }

  // The API's own refusal, status intact — a 403 for a role that does not hold
  // the route, a 404 for an event that does not exist. Both are final, and
  // EventSource treats a non-200 as final too, which is the point.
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
