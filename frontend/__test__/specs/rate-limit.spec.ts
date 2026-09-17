import { expect, test } from "@playwright/test";

import { config } from "../support/env";

/**
 * Request throttling (spec 018, Constitution Principle IX).
 *
 * Everything here drives the SECOND api instance — `api-throttle` in
 * playwright.config.ts, on its own port with deliberately tiny thresholds.
 * That is not tidiness: throttle state is keyed per client and lives in one
 * process's memory, and every request in a local run arrives from the same
 * address, so draining a bucket on the main API would refuse unrelated
 * scenarios until it refilled.
 *
 * That rig is configured with the AVAILABILITY CHECK at 1/s burst 2, booking
 * switched OFF individually, and the rest left at their shipped values — so one
 * file can prove the threshold binds, the master switch releases it, and a
 * single surface can be relieved without the others.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY AVAILABILITY AND NOT THE TICKET LOOKUP.
 *
 * This file used to drive `GET /api/v1/tickets/:code`, which was ideal for it:
 * a GET, cheap, and a miss spent allowance without needing a seeded ticket.
 * Spec 027 FR-140 removed that route along with the public ticket page, and its
 * throttle with it — a limiter configured for a route that does not exist is a
 * setting that silently means nothing.
 *
 * Availability is the closest surviving surface: per-IP, unauthenticated, and
 * cheap to hammer with a well-formed body for rows that do not exist. It is a
 * POST rather than a GET, which changes only the shape of the helper below.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const throttled = config.throttleApiURL;

const availabilityURL = `${throttled}/api/v1/ticket/availability`;

/**
 * A well-formed availability request for rows that do not exist.
 *
 * The limiter is middleware, so the request spends allowance whether or not the
 * ids resolve — which is exactly the hammering the limit exists to make
 * impractical, and why no scenario here needs seeded data.
 */
function availabilityRequest(headers: Record<string, string> = {}) {
  return fetch(availabilityURL, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({
      event_id: "11111111-1111-1111-1111-111111111111",
      items: [
        { ticket_type_id: "22222222-2222-2222-2222-222222222222", quantity: 1 },
      ],
    }),
  });
}

/** Fires n requests one after another and returns the status codes in order. */
async function statusesFor(
  n: number,
  headersFor: (i: number) => Record<string, string> = () => ({}),
): Promise<number[]> {
  const codes: number[] = [];
  for (let i = 0; i < n; i++) {
    const res = await availabilityRequest(headersFor(i));
    codes.push(res.status);
  }
  return codes;
}

test.describe("A throttled surface refuses past its configured threshold", () => {
  test.skip(!config.rateLimitEnabled, "run with E2E_RATE_LIMIT_ENABLED=true");

  test("the availability check starts refusing once the burst is spent", async () => {
    const codes = await statusesFor(12);

    expect(
      codes.some((c) => c === 429),
      `expected a 429 among ${codes.join(",")}`,
    ).toBe(true);

    // The refusals come after the allowance, not instead of it: the limit
    // shapes traffic, it does not close the endpoint.
    expect(codes[0]).not.toBe(429);
  });

  test("a refused caller is told to come back, not merely rejected", async () => {
    await statusesFor(12);

    const res = await availabilityRequest();
    if (res.status === 429) {
      // The refusal must be the API's own enveloped error, not a bare proxy
      // page — a guest-facing 429 is still a guest-facing response.
      expect(res.headers.get("content-type") ?? "").toContain("json");

      // And it is the THROTTLE refusing, not the handler: a refusal carries the
      // rate-limit envelope code rather than a decision about the request.
      //
      // Spec 013 FR-012a's third carve-out (2026-08-19 amendment): a throttled
      // check is not an availability race — nobody was faster, the guest is
      // being asked to slow down, and reloading will not help.
      const envelope = (await res.json()) as { code?: number; message?: string };
      expect(envelope.code).toBe(429001);

      // And it SAYS so, in the sentence booking already shows (spec 026
      // FR-019b). The limiter's own text was "rate limit exceeded", which every
      // surface that shows a 429001 message passed straight to the reader.
      expect(envelope.message).toBe(
        "Too many attempts. Please wait a moment and try again.",
      );
    }
  });

  test("a per-client limit cannot be shed by rotating X-Forwarded-For", async () => {
    // The regression for the bypass this feature closed. Before the fix every
    // one of these bought a fresh bucket and all twenty were served.
    const codes = await statusesFor(20, (i) => ({
      "X-Forwarded-For": `10.0.0.${i + 1}`,
    }));

    expect(
      codes.some((c) => c === 429),
      `a forged header must not mint fresh buckets; got ${codes.join(",")}`,
    ).toBe(true);
  });
});

test.describe("A surface switched off individually refuses nothing", () => {
  test.skip(!config.rateLimitEnabled, "run with E2E_RATE_LIMIT_ENABLED=true");

  // FR-022: the rig has booking switched off while availability stays on.
  // Proving one is relieved is only half the claim — the other must still bind,
  // or a passing test would also pass with the master switch off.
  test("booking is unthrottled while the availability check still refuses", async () => {
    const bookCodes: number[] = [];
    for (let i = 0; i < 30; i++) {
      const res = await fetch(`${throttled}/api/v1/ticket/book`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      bookCodes.push(res.status);
    }
    expect(
      bookCodes.every((c) => c !== 429),
      `booking is switched off and must never answer 429; got ${[...new Set(bookCodes)].join(",")}`,
    ).toBe(true);

    const availabilityCodes = await statusesFor(12);
    expect(
      availabilityCodes.some((c) => c === 429),
      "availability is still switched on and must still refuse",
    ).toBe(true);
  });
});

test.describe("With throttling off, nothing is refused for throttling", () => {
  test.skip(config.rateLimitEnabled, "run with E2E_RATE_LIMIT_ENABLED=false");

  // The other half of FR-020. SC-004 asks for at least 100 attempts.
  test("100 consecutive requests produce no throttle refusal", async () => {
    const codes = await statusesFor(100);

    expect(
      codes.every((c) => c !== 429),
      `no request may be throttled while the kill switch is off; got ${[...new Set(codes)].join(",")}`,
    ).toBe(true);
  });

  test("a forged header changes nothing when there is no limit to shed", async () => {
    const codes = await statusesFor(30, (i) => ({
      "X-Forwarded-For": `10.0.0.${i + 1}`,
    }));

    expect(codes.every((c) => c !== 429)).toBe(true);
  });
});

/**
 * The visitor surface's own budgets (spec 029 research R17).
 *
 * Identification answers whether an email holds a ticket at an event, so it is
 * worth enumerating — which is why it carries a per-address limit of its own
 * rather than riding the unthrottled public group with the board.
 *
 * The rig leaves it at the SHIPPED numbers (0.2/s, burst 5), so this is
 * evidence about the values that will actually run at a venue.
 */
test.describe("The visitor surface is throttled where it answers about people", () => {
  test.skip(!config.rateLimitEnabled, "run with E2E_RATE_LIMIT_ENABLED=true");

  /** A well-formed identification for an event that does not exist. */
  function identifyRequest() {
    return fetch(
      `${throttled}/api/v1/leaderboard/33333333-3333-3333-3333-333333333333/visitor/identify`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "someone@example.com" }),
      },
    );
  }

  /**
   * A visitor token minted on the throttled rig, for the two routes that need
   * one. Identification itself is throttled, so this spends allowance — which
   * is why it is called ONCE per scenario and the burst below is measured
   * against a route that has its own budget.
   */
  async function visitorToken(): Promise<string | null> {
    const response = await fetch(
      `${throttled}/api/v1/leaderboard/33333333-3333-3333-3333-333333333333/visitor/identify`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "someone@example.com" }),
      },
    );
    if (!response.ok) return null;
    const body = (await response.json()) as { data?: { token?: string } };
    return body.data?.token ?? null;
  }

  /** Fires `n` requests at one path and returns the statuses in order. */
  async function burst(
    n: number,
    path: string,
    init: RequestInit,
  ): Promise<number[]> {
    const codes: number[] = [];
    for (let i = 0; i < n; i++) {
      const response = await fetch(`${throttled}${path}`, init);
      codes.push(response.status);
    }
    return codes;
  }

  test("identification starts refusing once the burst is spent", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await identifyRequest()).status);

    // The allowance is spent first: the limit shapes the traffic, it does not
    // close the way in.
    expect(codes[0]).not.toBe(429);
    expect(
      codes.some((code) => code === 429),
      `expected a 429 among ${codes.join(",")}`,
    ).toBe(true);

    const refused = await identifyRequest();
    if (refused.status === 429) {
      const envelope = (await refused.json()) as { code?: number };
      expect(envelope.code).toBe(429001);
    }
  });

  /*
    The two visitor WRITES. Neither needs a real event or a valid token to
    prove the limiter binds: it is middleware, so a request spends allowance
    before any handler decides what to say — which is exactly the hammering the
    limit exists to make impractical.
  */
  test("changing a username starts refusing once the burst is spent", async () => {
    const codes = await burst(
      8,
      "/api/v1/leaderboard/33333333-3333-3333-3333-333333333333/visitor/username",
      {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "X-Visitor-Token": (await visitorToken()) ?? "not-a-token",
        },
        body: JSON.stringify({ username: "Arjuna" }),
      },
    );

    expect(
      codes.some((code) => code === 429),
      `expected a 429 among ${codes.join(",")}`,
    ).toBe(true);
  });

  test("minting story upload credentials starts refusing once the burst is spent", async () => {
    const codes = await burst(
      12,
      "/api/v1/leaderboard/33333333-3333-3333-3333-333333333333/story/upload-credentials",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "X-Visitor-Token": (await visitorToken()) ?? "not-a-token",
        },
        body: JSON.stringify({
          files: [
            { role: "follow_event", content_type: "image/jpeg" },
            { role: "follow_platform", content_type: "image/jpeg" },
            { role: "story", content_type: "image/jpeg" },
          ],
        }),
      },
    );

    expect(
      codes.some((code) => code === 429),
      `expected a 429 among ${codes.join(",")}`,
    ).toBe(true);
  });
});
