import { NextResponse, type NextRequest } from "next/server";

import { API_CODES, ApiError, apiRequest } from "@/lib/server/api";

/**
 * The guest's live payment status, proxied (frontend-architecture-refactor FR-005g).
 *
 * Settlement reaches the browser over a held-open connection, not by polling —
 * there is no refetch interval anywhere in this application. That has to keep
 * working once the browser stops knowing the API's address, and neither a page
 * nor an action can host a streaming response, which is why this third category
 * exists at all.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * READ-ONLY, and that is a hard rule (FR-006d).
 *
 * A route handler receives no framework origin check. That check is what pays
 * for the session credential being a cookie the browser attaches automatically,
 * so a mutating handler would be precisely the hole it closes everywhere else.
 * This one is a GET that forwards a GET.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orderNumber: string }> },
) {
  const { orderNumber } = await params;

  let upstream: Response;
  try {
    upstream = await apiRequest(
      `/ticket/checkout/${encodeURIComponent(orderNumber)}/status`,
      {
        headers: { Accept: "text/event-stream" },
        // The guest navigating away must close the upstream connection too, or
        // the API's cap of ten concurrent streams per address fills with
        // connections nobody is listening to.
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

  /**
   * The over-cap refusal is a plain JSON response, NOT a stream, and it has to
   * arrive as one.
   *
   * The API answers 429/429001 before any SSE framing when an address already
   * holds ten connections. Wrapping that in a stream would hand the browser an
   * `EventSource` that opens successfully and then says nothing — which reads as
   * a hung payment rather than a refusal, and `EventSource` would retry it
   * forever because only a network-level drop stops it.
   */
  if (!upstream.ok) {
    const body = (await upstream.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
    };
    return NextResponse.json(
      {
        code: body.code ?? upstream.status * 1000,
        message: body.message ?? "The status stream is unavailable.",
      },
      { status: upstream.status },
    );
  }

  /**
   * The body is piped through untouched, deliberately.
   *
   * The protocol carries a distinction this proxy must not flatten: unnamed
   * `data:` frames reach `onmessage`, while the server's **named** `keep-alive`
   * beat does not — the client uses exactly that difference to tell "the stream
   * is alive" from "the order changed". Parsing and re-emitting frames here
   * would be the obvious way to lose it.
   */
  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // `no-transform` matters as much as `no-cache`: a proxy that "helpfully"
      // compresses or rechunks the body can buffer it into silence.
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      // nginx buffers proxied responses by default, which turns a live stream
      // into one long pause followed by everything at once.
      "X-Accel-Buffering": "no",
    },
  });
}
