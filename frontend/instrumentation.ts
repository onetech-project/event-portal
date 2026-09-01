/**
 * The server-startup registration point (frontend-architecture-refactor FR-005q).
 *
 * `register` runs once per server instance, before the first request is served.
 * This is the hook a later specification attaches an exporter to — the whole
 * reason it exists now, while it costs one file, rather than later, when it
 * would mean revisiting whatever has been built on top of it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT MUST NOT REQUIRE A COLLECTOR.
 *
 * With none configured the application starts and serves normally, exactly as
 * the API already does — `InitTracing` there installs a no-op provider when
 * `OTEL_EXPORTER_OTLP_ENDPOINT` is empty, so nothing in the request path has to
 * check whether tracing is on. Same contract here: no exporter is a supported
 * state, not a degraded one, and it is the state every developer's machine and
 * the acceptance suite run in.
 *
 * Nothing is installed yet. Trace context is propagated by `lib/server/api.ts`
 * without an SDK — the API's sampler is parent-based and its propagator is
 * registered unconditionally, so correlation works today and the SDK is only
 * needed to EXPORT spans. Collection, shipping, dashboards, retention and
 * alerting belong to the follow-up specification.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import type { Instrumentation } from "next";

export async function register(): Promise<void> {
  // Only the Node.js server. The framework also calls this for the edge
  // runtime, where stdout logging and an OTLP exporter both behave differently
  // enough that a later specification should opt into it deliberately.
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { logStartup, configuredSampleRatio } =
    await import("./lib/server/logger");

  logStartup({
    runtime: process.env.NEXT_RUNTIME,
    otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? "",
    sampleRatio: configuredSampleRatio(),
  });
}

/**
 * Server errors the framework caught, written to the same stream as everything
 * else.
 *
 * The framework hands this the whole request — headers included, and those carry
 * the session cookie — so what reaches the log is chosen explicitly rather than
 * spread (FR-005p).
 *
 * `digest` is worth the line: it is also what the browser's error boundary
 * shows the user, so it is the only handle anyone has for "the page said
 * something went wrong, here is the code it gave me".
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  const { logServerError } = await import("./lib/server/logger");

  logServerError({
    method: request.method,
    route: request.path,
    message: error instanceof Error ? error.message : String(error),
    digest:
      typeof error === "object" && error !== null && "digest" in error
        ? String(error.digest)
        : undefined,
    source: context.routerKind
      ? `${context.routerKind}:${context.routeType}`
      : context.routeType,
  });
};
