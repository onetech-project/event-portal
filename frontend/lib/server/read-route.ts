/**
 * The one error contract every read-only route handler answers with
 * (frontend-architecture-refactor FR-005r-i, FR-006d-i).
 *
 * Nine handlers exist purely as the refetch path for a hydrated query, and
 * without this they would each carry their own copy of the same envelope
 * mapping. Nine copies is nine chances for one of them to answer a 404 as a 500
 * — which the browser retries, on a resource that will never appear.
 *
 * Server-only, and deliberately not a "call the API" function: the caller
 * supplies a *closure* naming its own upstream path, never a path, an address
 * or a credential (FR-003a, FR-014a). This helper never sees where the request
 * is going.
 */

import { NextResponse } from "next/server";

import { API_CODES, ApiError } from "./api";

/**
 * Runs a read against the ticketing API and answers with its result or its
 * error, preserving the numeric envelope code the client branches on (FR-003).
 *
 * `no-store` because every read behind one of these is live: quota, order
 * status, an admin list. A cached copy is a figure that has already moved.
 */
export async function proxyRead<T>(read: () => Promise<T>) {
  try {
    return NextResponse.json(await read(), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return NextResponse.json(
        { code: error.code, message: error.message },
        // status 0 is a transport failure — no response at all — which is a bad
        // gateway rather than a client error the browser should stop retrying.
        { status: error.status === 0 ? 502 : error.status },
      );
    }
    return NextResponse.json(
      { code: API_CODES.internal, message: "Something went wrong." },
      { status: 500 },
    );
  }
}
