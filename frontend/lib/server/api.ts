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
 * Numeric envelope codes callers branch on. Source of truth: `apperr.Numeric`
 * in `backend/pkg/apperr/apperr.go` — named rather than line-numbered, because
 * the range drifts every time a code is added. Callers branch on these rather
 * than on message text, which is why the numbers are the contract.
 */
export const API_CODES = {
  success: 200000,
  validation: 400001,
  insufficientQuota: 400002,
  hasOrders: 400008, // An ordered ticket type or package cannot be deleted.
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
   * A second payment session for one order, hit by a guest double-submitting
   * checkout — the difference between "you are already paying, here is the
   * code" and an unexplained error. Missing from the client this replaces.
   */
  paymentSessionDuplicate: 409006,
  /**
   * A booth's allowance for one ticket is spent (spec 027 FR-100).
   *
   * A CONFLICT, deliberately not a 404 or a 403: the ticket is valid and the
   * operator is entitled. Its message names the booth and the limit, which is
   * what an operator repeats to the person in front of them — so it is in
   * SPEAKABLE_CODES below and must stay there.
   */
  awardLimitReached: 409010,
  /**
   * A ticket presented twice at a gate (spec 027 FR-143).
   *
   * Its message names WHEN the ticket was first used, which is the whole point
   * of the refusal — so this belongs in SPEAKABLE_CODES and must stay there.
   * Without it the gate keeper reads "Something went wrong" and a ticket passed
   * back over a fence looks like a system fault.
   */
  ticketAlreadyUsed: 409011,
  /**
   * A ticket that has not been through the gate, presented at a till or a booth
   * (spec 027 FR-170).
   *
   * A CONFLICT and deliberately not a 404: the ticket is real and at the right
   * event, and the operator's next action — send this person to the entrance —
   * is only in the message. So it belongs in SPEAKABLE_CODES and must stay
   * there; generic, a cashier would turn a paying customer away instead of
   * pointing them at the gate.
   */
  ticketNotAdmitted: 409012,
  /**
   * A sale an admin is voiding for the second time (spec 027 FR-184).
   *
   * Belongs in SPEAKABLE_CODES: the message says the FIRST void worked and the
   * points are already back. Generic copy here would leave an admin unsure
   * whether they had reversed the sale once or not at all — and a void is not
   * idempotent in effect, so guessing is expensive.
   */
  saleAlreadyVoided: 409013,
  /**
   * A booth award removed for the second time (FR-186). The booth twin of the
   * code above, speakable for the same reason — but decided elsewhere: a sale
   * is a row with a flag, while a booth award is a ledger entry that cannot be
   * stamped, so this one comes from a unique index refusing the correction.
   */
  awardAlreadyReversed: 409014,
  leaderboardNotOpen: 409015, // Spec 028 FR-275: outside the leaderboard window.
  leaderboardClosed: 409016, // Both carry `{ from, to }`; see lib/server/scan-refusal.ts.
  orderExpired: 410001,
  rateLimited: 429001,
  internal: 500000,
  paymentInitiationFailed: 502001,
  network: 0, // Transport failure — the server never answered.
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
  // PATCH joined the list for spec 027's tenant and booth updates, which the
  // contract specifies as partial: a field left out means "leave it alone", and
  // PUT would say the opposite.
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";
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
    headers: { Authorization: `Bearer ${token}` },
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
