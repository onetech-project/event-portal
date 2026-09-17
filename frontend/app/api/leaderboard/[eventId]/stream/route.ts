import { NextResponse, type NextRequest } from "next/server";

import { API_CODES, ApiError, apiRequest } from "@/lib/server/api";
import { readVisitorToken } from "@/lib/server/visitor";

/**
 * The public leaderboard's live stream, proxied (spec 029 research R9).
 *
 * READ-ONLY, like every route handler: a GET that forwards a GET.
 *
 * The visitor token is forwarded WHEN THE VISITOR HAS ONE, and its absence is
 * never a refusal. An anonymous viewer — a venue screen — gets the board; an
 * identified visitor additionally learns when their own entry changed, which is
 * what refreshes their standing. The token stays server-side: the browser holds
 * it in an HttpOnly cookie it cannot read.
 *
 * `apiRequest` rather than a bare fetch, so the viewer's address is forwarded:
 * the API caps open streams per address, and without it every viewer would
 * arrive as this server and share one cap.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await params;
  const visitorToken = (await readVisitorToken(eventId)) ?? undefined;

  let upstream: Response;
  try {
    upstream = await apiRequest(
      `/leaderboard/${encodeURIComponent(eventId)}/stream`,
      {
        headers: { Accept: "text/event-stream" },
        visitorToken,
        // The viewer leaving must close the upstream connection, or the
        // per-address cap fills with streams nobody is reading.
        signal: request.signal,
      },
    );
  } catch (error) {
    const failure =
      error instanceof ApiError
        ? error
        : new ApiError(502, API_CODES.internal, "Could not reach the server.");
    return NextResponse.json(
      { code: failure.code, message: failure.message },
      { status: failure.status === 0 ? 502 : failure.status },
    );
  }

  // A refusal — over the connection cap, an unknown event — arrives as JSON,
  // not as a stream that opens and then says nothing.
  if (!upstream.ok || upstream.body === null) {
    const body = (await upstream.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
    };
    return NextResponse.json(
      {
        code: body.code ?? upstream.status * 1000,
        message: body.message ?? "The leaderboard stream is unavailable.",
      },
      { status: upstream.status },
    );
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
