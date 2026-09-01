/**
 * Structured server-side logging, and the trace context that joins it to the
 * API's own logs.
 *
 * This refactor makes server-side failures invisible: a request that today fails
 * in the browser's network panel will, afterwards, fail inside a process nobody
 * is watching. What follows is the SEAM only (frontend-architecture-refactor FR-005l–FR-005q) —
 * records written to standard output in the shape the container runtime already
 * collects, and a trace context the API already knows how to continue.
 * Collection, shipping, dashboards, retention and alerting are a separate
 * specification and deliberately absent here.
 *
 * No transport, no worker thread, no exporter. Write to stdout; let the runtime
 * ship it. Anything else bundles badly under this framework and would have to be
 * unpicked by the specification that does the real work.
 */

/**
 * The field names are the API's, not ours (FR-005o).
 *
 * `time`, `level` and `msg` are what Go's slog JSONHandler emits, and `trace_id`
 * / `span_id` are what `backend/pkg/logger/logger.go` stamps onto every record
 * logged with a context. Emitting correlation identifiers under different names
 * produces two log streams that look correlated and are not — you would discover
 * it while trying to follow a failure across the boundary, which is the worst
 * possible moment.
 */
type Level = "DEBUG" | "INFO" | "WARN" | "ERROR";

const SERVICE_NAME = process.env.OTEL_SERVICE_NAME ?? "ticketing-frontend";

/**
 * A span's identity, and whether anything downstream should keep it.
 *
 * `parentSpanId` is recorded but not emitted: it exists so a future exporter can
 * build a real span from this without the call sites changing.
 */
export type TraceContext = {
  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  sampled: boolean;
};

/** `00-<32 hex trace id>-<16 hex span id>-<2 hex flags>` — W3C traceparent. */
const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const NULL_TRACE_ID = "0".repeat(32);
const NULL_SPAN_ID = "0".repeat(16);

function randomHex(bytes: number): string {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The head-sampling probability applied when THIS server roots a trace.
 *
 * Same variable name and same default as the API reads (`config.go:242`), and
 * that symmetry is load-bearing. The API's sampler is `ParentBased`, so once we
 * send a traceparent its own ratio stops applying to anything we originate — and
 * after this refactor we originate everything. Sending a flag chosen by a
 * different rule than the API's own would silently change how much of the system
 * is traced, in a file nobody would think to look at.
 */
function sampleRatio(): number {
  const raw = Number(process.env.OTEL_TRACES_SAMPLER_ARG);
  return Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 1) : 1;
}

/**
 * Decides sampling from the trace id rather than from a fresh random draw, which
 * is how OpenTelemetry's own ratio sampler does it: the decision is then a pure
 * function of the trace, so every service that re-derives it agrees.
 */
function sampledByRatio(traceId: string): boolean {
  const ratio = sampleRatio();
  if (ratio >= 1) return true;
  if (ratio <= 0) return false;

  const lower = BigInt(`0x${traceId.slice(16)}`);
  const threshold = BigInt(Math.floor(ratio * 2 ** 64));
  return lower < threshold;
}

/**
 * Continues an inbound trace, or roots a new one.
 *
 * Continuing matters more than it looks: the API registers its W3C propagator
 * *unconditionally* and samples parent-based, with a source comment saying it
 * expects an upstream service to become the trace root. It was written for this.
 *
 * An unparseable or all-zero traceparent is treated as absent rather than
 * rejected — a malformed header from somewhere upstream should cost a
 * correlation, not a request.
 */
export function newTraceContext(inbound?: string | null): TraceContext {
  const match = inbound ? TRACEPARENT.exec(inbound.trim().toLowerCase()) : null;

  if (match && match[1] !== NULL_TRACE_ID && match[2] !== NULL_SPAN_ID) {
    return {
      traceId: match[1],
      parentSpanId: match[2],
      spanId: randomHex(8),
      sampled: (Number.parseInt(match[3], 16) & 0x01) === 1,
    };
  }

  const traceId = randomHex(16);
  return {
    traceId,
    parentSpanId: null,
    spanId: randomHex(8),
    sampled: sampledByRatio(traceId),
  };
}

/** The header value to send upstream for this span. */
export function traceparent(trace: TraceContext): string {
  return `00-${trace.traceId}-${trace.spanId}-${trace.sampled ? "01" : "00"}`;
}

/**
 * Everything a call record may carry — and, by being a closed type, everything
 * it may NOT (FR-005p).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NO PERSONAL DATA. This is a type, not a convention, on purpose.
 *
 * The guest journey carries buyer and holder names, email addresses and phone
 * numbers, and the natural instinct once calls move server-side is to log the
 * request and response bodies — they are right there, and they are exactly what
 * you want when something breaks. There is no slot for them here, so reaching
 * for one is a compile error rather than a habit.
 *
 * Records carry identifiers, routes, status and timing. Never holder or buyer
 * fields, never payment credentials, never session tokens. The failure this
 * prevents is silent, durable, and discovered by someone other than whoever
 * caused it.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type ApiCallRecord = {
  method: string;
  /** Path only. `logApiCall` drops any query string before writing it. */
  route: string;
  /** HTTP status, or 0 when the server never answered. */
  status: number;
  /** The numeric envelope code (FR-005m). */
  code: number;
  durationMs: number;
  /**
   * The API's own message, on failures.
   *
   * Permitted because it is contract text the API composes from a fixed registry
   * (`pkg/apperr/apperr.go`), not an echo of anything submitted. Capped anyway:
   * a proxy or gateway in front of the API can answer with an HTML page, and a
   * whole page in a log line helps nobody.
   */
  message?: string;
};

const MAX_MESSAGE = 200;

/**
 * Records one call to the ticketing API.
 *
 * Called from `lib/server/api.ts` and nowhere else — that wrapper is the single
 * place every API call passes through, which is what makes this one
 * implementation rather than one per call site (FR-005m).
 */
export function logApiCall(record: ApiCallRecord, trace?: TraceContext): void {
  const level: Level =
    record.status === 0 || record.status >= 500
      ? "ERROR"
      : record.status >= 400
        ? "WARN"
        : "INFO";

  write(level, "api call", trace, {
    method: record.method,
    // The query string goes. Paths carry identifiers — order numbers, ticket
    // codes — which the contract permits; query strings are where a lookup by
    // email or phone number would arrive, which it does not.
    route: record.route.split("?")[0],
    status: record.status,
    code: record.code,
    duration_ms: record.durationMs,
    ...(record.message
      ? { message: record.message.slice(0, MAX_MESSAGE) }
      : {}),
  });
}

/**
 * A server-side failure that never reached a network panel.
 *
 * Closed for the same reason as `ApiCallRecord`: the framework hands the error
 * handler the whole request, headers included, and those headers carry the
 * session cookie (FR-005p). There is no slot for them.
 */
export type ServerErrorRecord = {
  method: string;
  /** Path only. The query string is dropped before writing, as above. */
  route: string;
  message: string;
  /** The framework's digest, which the browser's error boundary also shows. */
  digest?: string;
  /** Where it happened — a render, an action, a route handler. */
  source?: string;
};

/**
 * Records an unhandled server error.
 *
 * This is the seam's real justification. Before this refactor a failed request
 * showed up in the visitor's own network panel; afterwards it happens inside a
 * process nobody is watching, and without this it leaves no trace at all.
 */
export function logServerError(record: ServerErrorRecord): void {
  write("ERROR", "server error", undefined, {
    method: record.method,
    route: record.route.split("?")[0],
    message: record.message.slice(0, MAX_MESSAGE),
    ...(record.digest ? { digest: record.digest } : {}),
    ...(record.source ? { source: record.source } : {}),
  });
}

/** Records that the server came up, and what observability it came up with. */
export function logStartup(attrs: {
  runtime: string;
  otlpEndpoint: string;
  sampleRatio: number;
}): void {
  write("INFO", "server starting", undefined, {
    runtime: attrs.runtime,
    // Empty means no collector, which is a supported state, not a warning
    // (FR-005q). Recorded so "why are there no traces" has an answer in the log
    // rather than requiring someone to go and read the environment.
    otlp_endpoint: attrs.otlpEndpoint || "<none>",
    sample_ratio: attrs.sampleRatio,
  });
}

/** The configured head-sampling ratio, for the startup record. */
export function configuredSampleRatio(): number {
  return sampleRatio();
}

function write(
  level: Level,
  msg: string,
  trace: TraceContext | undefined,
  attrs: Record<string, unknown>,
): void {
  const line =
    JSON.stringify({
      time: new Date().toISOString(),
      level,
      msg,
      service: SERVICE_NAME,
      ...(trace ? { trace_id: trace.traceId, span_id: trace.spanId } : {}),
      ...attrs,
    }) + "\n";

  // `console.log` rather than `process.stdout.write`, which is what a
  // structured logger normally reaches for.
  //
  // `instrumentation.ts` imports this module, and the framework compiles that
  // file for the edge runtime as well as the Node one. Any mention of
  // `process.stdout` anywhere it can reach is reported as an unsupported Node
  // API on every dev start — the report is accurate, and no arrangement of
  // guards inside this file silences it, because the analysis is of the
  // reference and not of whether the branch runs.
  //
  // Nothing is lost. Under `node server.js` this is a write to the same
  // descriptor with the same newline; the difference is confined to `next dev`,
  // which is not where anything collects logs.
  console.log(line);
}
