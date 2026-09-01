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

import { apiBaseUrl } from "./env";
import {
  logApiCall,
  newTraceContext,
  traceparent,
  type TraceContext,
} from "./logger";
import { readSessionToken } from "./session";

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
 * Numeric envelope codes callers branch on.
 *
 * Source of truth: `backend/pkg/apperr/apperr.go:97-158`. Callers branch on
 * these rather than on message text, which is why the numbers and not the
 * strings are the contract.
 */
export const API_CODES = {
  success: 200000,
  validation: 400001,
  insufficientQuota: 400002,
  termsNotAccepted: 400003,
  /**
   * An icon key outside the recognised catalogue, from the admin content
   * editor. Reachable from the frontend and missing from the client this
   * replaces (FR-003) — without it the admin sees a generic failure for a
   * mistake the API described precisely.
   */
  unknownIcon: 400004,
  unauthorized: 401001,
  notFound: 404001,
  termsNotAuthored: 404002,
  termsMissing: 409001,
  termsChanged: 409002,
  termsNotRecorded: 409003,
  paymentAlreadyStarted: 409004,
  paymentNotStarted: 409005,
  /**
   * A second payment session opened for one order. Also reachable and also
   * missing from the client this replaces: a guest double-submitting checkout
   * hits it, and it is the difference between "you are already paying, here is
   * the code" and an unexplained error.
   */
  paymentSessionDuplicate: 409006,
  orderExpired: 410001,
  rateLimited: 429001,
  internal: 500000,
  paymentInitiationFailed: 502001,
  /** Transport failure — the server never answered. */
  network: 0,
} as const;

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
  method?: "GET" | "POST" | "PUT" | "DELETE" | "HEAD";
  body?: unknown;
  headers?: Record<string, string>;
  /** Attach the admin session credential. See `adminFetch`. */
  auth?: boolean;
  signal?: AbortSignal;
};

/**
 * Whether headers set by an upstream proxy may be believed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * This flag is the whole of the frontend's half of FR-005c/FR-005d, so it is
 * worth being plain about what it buys.
 *
 * The API is about to stop accepting a forwarded address from anyone except
 * this server (FR-005d). That closes the spoofing hole only if this server does
 * not launder it: forwarding a visitor-supplied header unchecked would let any
 * visitor claim any address, through us, and the narrowing would achieve
 * nothing.
 *
 * The framework gives a server component no access to the socket's peer
 * address — there is no equivalent of it in this version — so a proxy header is
 * the only source available, and whether it can be believed is a fact about the
 * deployment's topology rather than anything this code can determine. Hence a
 * setting.
 *
 * Default true, because every environment where the limits matter has a proxy in
 * front of it, and the two failure modes are not symmetric. Trusting the header
 * with no proxy present costs a determined visitor's evasion of a rate limit
 * they could already evade. NOT forwarding costs every honest guest: they all
 * arrive at the API from one address, and the eleventh is refused checkout
 * because ten others are mid-payment (SC-021).
 * ─────────────────────────────────────────────────────────────────────────────
 */
function trustProxyHeaders(): boolean {
  return process.env.TRUST_PROXY_HEADERS !== "false";
}

/**
 * The visitor's address, as far as this server can tell.
 *
 * `x-real-ip` first: a proxy sets it to the peer it actually accepted the
 * connection from, overwriting anything the client sent. `x-forwarded-for` is a
 * chain, and the LAST entry is the one the nearest proxy appended — the first is
 * whatever the client claimed, which is the classic way this check is got wrong.
 *
 * Null when there is nothing to go on. Then no header is sent and the API sees
 * this server's address for every guest, which is honest about what we know and
 * is the local-development case.
 */
async function clientAddress(): Promise<string | null> {
  if (!trustProxyHeaders()) return null;

  try {
    const inbound = await headers();

    const realIP = inbound.get("x-real-ip")?.trim();
    if (realIP) return realIP;

    const chain = inbound.get("x-forwarded-for");
    if (!chain) return null;

    const hops = chain
      .split(",")
      .map((hop) => hop.trim())
      .filter(Boolean);
    return hops.at(-1) ?? null;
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
  const { method = "GET", body, headers: extra = {}, auth, signal } = options;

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
    outgoing.Authorization = `Bearer ${token}`;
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
export async function adminFetch<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  return apiFetch<T>(path, { ...options, auth: true });
}

/**
 * A file the API returned as raw bytes, with the name the server gave it.
 *
 * The only endpoints answering this way are the admin document downloads (spec
 * 026): a PDF is bytes, and wrapping it in the JSON envelope would mean
 * base64-inflating a document to carry a code that is always 200000. Errors on
 * those routes still ride the envelope, because the caller branches on the code.
 */
export type DownloadedFile = {
  blob: Blob;
  /** From Content-Disposition, or "" when the header is absent or unparseable. */
  filename: string;
};

/**
 * Calls an authenticated admin endpoint that answers with bytes rather than JSON.
 *
 * A sibling of adminFetch rather than a flag on it: the return type differs, and
 * a boolean argument that changes what a function returns is harder to read than
 * two functions.
 *
 * It runs on this side because the credential does. The cookie is `HttpOnly`
 * (FR-006), so the browser cannot attach it and cannot reach the API at all —
 * the bytes are fetched here and streamed back through the read-only route
 * handler at `app/api/admin/orders/[id]/[document]`, which is the only caller.
 * That also keeps the token out of the URL: a query-string credential would be a
 * working admin session written into API logs, proxy logs and browser history
 * (FR-016).
 */
export async function adminFetchBlob(path: string): Promise<DownloadedFile> {
  const response = await apiRequest(path, { auth: true });

  if (!response.ok) {
    throw await toApiError(response);
  }

  return {
    blob: await response.blob(),
    filename: filenameFromDisposition(
      response.headers.get("Content-Disposition"),
    ),
  };
}

/**
 * Reads the filename out of a Content-Disposition header.
 *
 * Returns "" rather than guessing when the header is missing or does not carry a
 * filename — the caller has the order number and can build a better fallback than
 * anything derivable here.
 */
function filenameFromDisposition(header: string | null): string {
  if (!header) {
    return "";
  }
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(header);
  return match ? decodeURIComponent(match[1].trim()) : "";
}

/**
 * The envelope's error, or a well-formed stand-in when there is no envelope.
 *
 * `data` is carried on the error but never logged: on a validation failure it is
 * a map keyed by the fields the guest submitted (FR-005p).
 */
async function toApiError(response: Response): Promise<ApiError> {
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
