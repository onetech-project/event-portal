/**
 * The only module in this codebase that addresses the ticketing API
 * (frontend-architecture-refactor FR-003).
 *
 * Everything the browser used to do directly comes through here: the envelope
 * contract, the admin credential, the visitor's address, the trace context and
 * the log record. Concentrating them is the point — each is an obligation that
 * would otherwise be one implementation per call site, and the ones that are
 * easy to forget are exactly the ones whose absence is invisible until
 * production.
 *
 * Enforced by lint, not by this comment: referencing the API's address outside
 * `lib/server/` fails the lint step (FR-005f).
 */

import { headers } from "next/headers";

import { API_CODES } from "./api-codes";
import { apiBaseUrl } from "./env";
import {
  logApiCall,
  newTraceContext,
  traceparent,
  type TraceContext,
} from "./logger";
import { clientAddressFrom } from "./client-address";
import { SESSION_COOKIE, readSessionToken } from "./session";

export { API_CODES };

/**
 * The one JSON shape every endpoint returns (spec 008, clarification
 * 2026-08-05): success is code 200000 with the payload in data; errors carry a
 * numeric code from the registry in contracts/api.md and optional detail data
 * (a validation field map, the current QR payload on 409004).
 */
type Envelope<T> = {
  code: number;
  message: string;
  data: T;
};

/**
 * An error carrying the API's numeric envelope code, so callers branch on the
 * contract rather than on message text. data holds the error's detail payload
 * when the contract attaches one (field map, current QR payload).
 *
 * status is 0 for a transport failure, where the server never answered.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: number;
  readonly data: unknown;

  constructor(
    status: number,
    code: number,
    message: string,
    data: unknown = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export type RequestOptions = {
  // PATCH joined the list for spec 027's tenant and booth updates, which the
  // contract specifies as partial: a field left out means "leave it alone", and
  // PUT would say the opposite.
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
  body?: unknown;
  headers?: Record<string, string>;
  /** Attach the admin session credential. See `adminFetch`. */
  auth?: boolean;
  /**
   * The visitor token read from the visitor's HttpOnly cookie, sent as
   * `X-Visitor-Token` (spec 029). It is an ASSERTION that an email holding a
   * ticket was supplied, never a session — callers name it as such.
   */
  visitorToken?: string;
  signal?: AbortSignal;
};

/**
 * The visitor's address, as far as this server can tell.
 *
 * The rule itself lives in `client-address.ts`, because the request gatekeeper
 * needs it too and cannot call `headers()` (spec 030).
 */
async function clientAddress(): Promise<string | null> {
  try {
    return clientAddressFrom(await headers());
  } catch {
    // Outside a request scope there is no visitor to describe.
    return null;
  }
}

/** The inbound trace to continue, if this request is part of one. */
async function inboundTraceparent(): Promise<string | null> {
  try {
    return (await headers()).get("traceparent");
  } catch {
    return null;
  }
}

type Sent = {
  response: Response;
  trace: TraceContext;
  method: string;
  startedAt: number;
};

/**
 * Builds the request, sends it, and leaves the log record to its caller.
 *
 * Exactly one record is written per call, and which one depends on how far the
 * response gets: a transport failure is recorded here because there is nothing
 * further to learn, while an answered request is recorded by whichever entry
 * point below reads it — only they know the envelope code, and reading the body
 * to find it here would consume it.
 */
async function send(path: string, options: RequestOptions): Promise<Sent> {
  const {
    method = "GET",
    body,
    headers: extra = {},
    auth,
    visitorToken,
    signal,
  } = options;

  const trace = newTraceContext(await inboundTraceparent());
  const outgoing: Record<string, string> = {
    ...extra,
    // W3C trace context (FR-005n). The API registers its propagator
    // unconditionally and samples parent-based — it was written expecting an
    // upstream service to become the trace root.
    traceparent: traceparent(trace),
  };

  if (body !== undefined) {
    outgoing["Content-Type"] = "application/json";
  }

  // The forwarded address (FR-005c). Sent as a single-entry chain rather than
  // by appending to the inbound one: the API takes the client address from this
  // header, and one address it can trust is worth more to it than a topology it
  // cannot verify.
  const address = await clientAddress();
  if (address) {
    outgoing["X-Forwarded-For"] = address;
  }

  if (auth) {
    const token = await readSessionToken();
    if (!token) {
      throw new ApiError(
        401,
        API_CODES.unauthorized,
        "Your session has expired. Please sign in again.",
      );
    }
    // A COOKIE HEADER, NOT A BEARER (spec 030). The credential is opaque and
    // stateful: the API hashes it, looks up the session and renews it in the
    // same statement, so a revocation reaches this application on its very next
    // call.
    //
    // The `Authorization` slot is deliberately left empty. It belongs to the
    // STATELESS token, which is accepted on its signature alone and survives a
    // revocation until it expires — this application never holds one, and
    // keeping the two carriers in different headers is what makes that visible
    // in a log and in a packet capture rather than a matter of trust.
    outgoing.Cookie = `${SESSION_COOKIE}=${token}`;
  }

  // The visitor token travels server-to-server only: the browser holds it in an
  // HttpOnly cookie it cannot read, and never addresses the API (Principle X).
  if (visitorToken) {
    outgoing["X-Visitor-Token"] = visitorToken;
  }

  const init: RequestInit = {
    method,
    // Never a reusable render cache (FR-004, Constitution Principle VII). Event
    // listings, ticket types, packages and quota are live inventory, and a
    // cached response would offer a guest tickets that are gone. The API answers
    // these from its own cache, which the last committed write refreshed — going
    // through it is what keeps the answer current, not going around it.
    //
    // REDUNDANT SINCE `cacheComponents`, AND KEPT ANYWAY (FR-024f, research R25).
    // Under that flag nothing is cached unless a scope opts in with `"use
    // cache"`, so this line now asserts what is already the default rather than
    // changing anything. Do not delete it as dead configuration: asserting a
    // default is not the same as being wrong, and this is the only thing
    // standing between FR-004 and a silent regression if the flag is ever
    // reverted — at which point fetch caching returns and its absence would be
    // invisible until a guest is sold a ticket that is gone.
    cache: "no-store",
    headers: outgoing,
    ...(signal ? { signal } : {}),
  };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }

  const startedAt = performance.now();
  try {
    const response = await fetch(`${apiBaseUrl()}${path}`, init);
    return { response, trace, method, startedAt };
  } catch (error) {
    logApiCall(
      {
        method,
        route: path,
        status: 0,
        code: API_CODES.network,
        durationMs: elapsed(startedAt),
        // The transport's own message — "fetch failed", a DNS error — never a
        // body, because there is none.
        message: error instanceof Error ? error.message : "transport failure",
      },
      trace,
    );
    // A DNS failure or a dropped connection surfaces as a TypeError; wrapping it
    // means callers only ever handle one error shape.
    throw new ApiError(
      0,
      API_CODES.network,
      "Could not reach the server. Check your connection and try again.",
    );
  }
}

function elapsed(startedAt: number): number {
  return Math.round(performance.now() - startedAt);
}

/**
 * Issues the request and returns the raw response.
 *
 * Exists as its own entry point for the three responses that carry no envelope:
 * the payment status stream, the QR image, and `HEAD`. They need to reach the
 * API through this module rather than around it, or FR-003's "only place" stops
 * being true the moment one of them is written.
 */
export async function apiRequest(
  path: string,
  options: RequestOptions = {},
): Promise<Response> {
  const { response, trace, method, startedAt } = await send(path, options);

  logApiCall(
    {
      method,
      route: path,
      status: response.status,
      // Nothing here reads the body — a stream must stay unread and a blob is
      // not an envelope — so the status is all there is to record. The
      // status-scaled form keeps the numeric-code invariant callers rely on.
      code: response.ok ? API_CODES.success : response.status * 1000,
      durationMs: elapsed(startedAt),
    },
    trace,
  );

  return response;
}

/**
 * Calls the API and returns the envelope's unwrapped data.
 *
 * Throws `ApiError` on anything else, preserving the numeric code, the API's
 * message and any detail payload, so callers branch on the contract rather than
 * on message text (FR-003).
 */
export async function apiFetch<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { response, trace, method, startedAt } = await send(path, options);

  if (!response.ok) {
    const error = await toApiError(response);
    logApiCall(
      {
        method,
        route: path,
        status: error.status,
        code: error.code,
        durationMs: elapsed(startedAt),
        message: error.message,
      },
      trace,
    );
    throw error;
  }

  const record = {
    method,
    route: path,
    status: response.status,
    code: API_CODES.success,
    durationMs: elapsed(startedAt),
  };

  if (
    response.status === 204 ||
    response.headers.get("Content-Length") === "0"
  ) {
    logApiCall(record, trace);
    return undefined as T;
  }

  const text = await response.text();
  if (text === "") {
    logApiCall(record, trace);
    return undefined as T;
  }

  const envelope = JSON.parse(text) as Envelope<T>;
  // The envelope's own code rather than an assumed 200000: a 2xx that carries
  // some other code is exactly the disagreement worth having in the log.
  logApiCall({ ...record, code: envelope.code ?? API_CODES.success }, trace);
  return envelope.data;
}

/** Calls an authenticated admin endpoint, attaching the session credential. */
/**
 * Opens a long-lived upstream stream as the signed-in staff user.
 *
 * Separate from `adminFetch` because that awaits and parses a JSON body, which
 * for a stream means waiting for it to end. This hands back the raw `Response`
 * so a route handler can pipe the body through untouched.
 *
 * It lives HERE rather than in the route because the API's address is read only
 * inside `lib/server/` (FR-001, FR-029) — a route reaching for `apiBaseUrl`
 * directly is the restricted import this wrapper exists to remove.
 */
export async function openAdminStream(
  path: string,
  signal: AbortSignal,
): Promise<Response> {
  const token = await readSessionToken();
  if (!token) {
    throw new ApiError(
      401,
      API_CODES.unauthorized,
      "Your session has expired. Please sign in again.",
    );
  }

  return fetch(`${apiBaseUrl()}${path}`, {
    // The cookie carrier, exactly as `adminFetch` above sends it — this stream
    // is authenticated the same way every other staff call is, and its session
    // is re-checked on every heartbeat.
    headers: { Cookie: `${SESSION_COOKIE}=${token}` },
    // The client going away must close the upstream connection too, or the API
    // keeps a subscriber alive for a browser that has gone.
    signal,
    cache: "no-store",
  });
}

export async function adminFetch<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  return apiFetch<T>(path, { ...options, auth: true });
}

/**
 * The envelope's error, or a well-formed stand-in when there is no envelope.
 *
 * `data` is carried on the error but never logged: on a validation failure it is
 * a map keyed by the fields the guest submitted (FR-005p).
 */
export async function toApiError(response: Response): Promise<ApiError> {
  const fallback = `Request failed with status ${response.status}.`;

  try {
    const body = (await response.json()) as Partial<Envelope<unknown>>;
    return new ApiError(
      response.status,
      body.code ?? response.status * 1000,
      body.message ?? fallback,
      body.data ?? null,
    );
  } catch {
    // A proxy or gateway can return HTML or plain text; the caller still needs a
    // well-formed error. status*1000 keeps the numeric-code invariant.
    return new ApiError(response.status, response.status * 1000, fallback);
  }
}
