import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  mock,
  spyOn,
} from "bun:test";

import {
  logApiCall,
  logServerError,
  newTraceContext,
  traceparent,
} from "./logger";

function captureLines(): () => Record<string, unknown>[] {
  const written: string[] = [];
  spyOn(console, "log").mockImplementation((chunk: string) => {
    written.push(chunk);
  });
  return () =>
    written.map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("trace context", () => {
  beforeEach(() => {
    delete process.env.OTEL_TRACES_SAMPLER_ARG;
  });

  it("continues an inbound trace under a new span", () => {
    const inbound = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

    const trace = newTraceContext(inbound);

    expect(trace.traceId).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
    expect(trace.parentSpanId).toBe("00f067aa0ba902b7");
    expect(trace.spanId).not.toBe("00f067aa0ba902b7");
    expect(trace.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(trace.sampled).toBe(true);
  });

  it("carries an upstream decision not to sample", () => {
    const trace = newTraceContext(
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00",
    );

    expect(trace.sampled).toBe(false);
    expect(traceparent(trace)).toMatch(
      /^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-00$/,
    );
  });

  // A malformed header from somewhere upstream should cost a correlation, not a
  // request — so it is treated as absent rather than rejected.
  it.each([
    ["absent", null],
    ["malformed", "not-a-traceparent"],
    [
      "a future version",
      "01-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    ],
    ["all-zero", `00-${"0".repeat(32)}-${"0".repeat(16)}-01`],
  ])("roots a new trace when the inbound one is %s", (_label, inbound) => {
    const trace = newTraceContext(inbound);

    expect(trace.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(trace.traceId).not.toBe("0".repeat(32));
    expect(trace.parentSpanId).toBeNull();
  });

  // The API samples parent-based, so once we send a traceparent our flag decides
  // what it keeps. Reading the same variable it does keeps the two in step.
  it("applies the configured ratio when it roots the trace", () => {
    process.env.OTEL_TRACES_SAMPLER_ARG = "0";

    expect(newTraceContext(null).sampled).toBe(false);

    process.env.OTEL_TRACES_SAMPLER_ARG = "1";

    expect(newTraceContext(null).sampled).toBe(true);
  });

  it("never overrides an upstream decision with the local ratio", () => {
    process.env.OTEL_TRACES_SAMPLER_ARG = "0";

    const trace = newTraceContext(
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    );

    expect(trace.sampled).toBe(true);
  });
});

describe("records", () => {
  let read: () => Record<string, unknown>[];

  beforeEach(() => {
    read = captureLines();
  });

  afterEach(() => {
    mock.restore();
  });

  it("writes one JSON object per line, on the API's field names", () => {
    const trace = newTraceContext(
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    );

    logApiCall(
      {
        method: "GET",
        route: "/events/summer-fest",
        status: 200,
        code: 200000,
        durationMs: 12,
      },
      trace,
    );

    const [record] = read();
    expect(record).toMatchObject({
      level: "INFO",
      msg: "api call",
      method: "GET",
      route: "/events/summer-fest",
      status: 200,
      code: 200000,
      duration_ms: 12,
      trace_id: "4bf92f3577b34da6a3ce929d0e0e4736",
    });
    // slog's own key names, so both services' streams parse identically.
    expect(record.time).toEqual(expect.any(String));
    expect(record.span_id).toMatch(/^[0-9a-f]{16}$/);
  });

  it.each([
    [200, "INFO"],
    [404, "WARN"],
    [500, "ERROR"],
    [0, "ERROR"],
  ])("records status %i at %s", (status, level) => {
    logApiCall({
      method: "GET",
      route: "/events",
      status,
      code: status * 1000,
      durationMs: 1,
    });

    expect(read()[0].level).toBe(level);
  });

  // FR-005p. A query string is where a lookup by email or phone number would
  // arrive; a path carries identifiers, which the contract permits.
  it("drops the query string from the logged route", () => {
    logApiCall({
      method: "GET",
      route: "/tickets/lookup?email=guest@example.com&phone=628123456789",
      status: 200,
      code: 200000,
      durationMs: 3,
    });

    const line = JSON.stringify(read()[0]);
    expect(read()[0].route).toBe("/tickets/lookup");
    expect(line).not.toContain("guest@example.com");
    expect(line).not.toContain("628123456789");
  });

  it("caps a message so an upstream HTML page cannot fill the log", () => {
    logApiCall({
      method: "GET",
      route: "/events",
      status: 502,
      code: 502000,
      durationMs: 4,
      message: "x".repeat(5_000),
    });

    expect(String(read()[0].message)).toHaveLength(200);
  });

  it("records a server error without the request that carried it", () => {
    logServerError({
      method: "POST",
      route: "/super-admin/events?token=secret",
      message: "boom",
      digest: "1234567890",
      source: "app:action",
    });

    const [record] = read();
    expect(record).toMatchObject({
      level: "ERROR",
      msg: "server error",
      route: "/super-admin/events",
      digest: "1234567890",
      source: "app:action",
    });
    expect(JSON.stringify(record)).not.toContain("secret");
  });
});
