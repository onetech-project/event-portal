import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { checkStaffSession } from "./staff-session-check";

/**
 * Asking the API whether a staff session is still live (spec 030 US2).
 *
 * THE ANSWER THIS FILE REALLY GUARDS IS `unknown`. "Live" and "ended" are the
 * easy halves and would be noticed the first time anyone signed in; treating a
 * timeout or a 500 as a revocation would sign every staff member out the moment
 * the API hiccuped, and it would look exactly like sessions expiring early
 * (FR-014).
 */

const fetchMock = vi.fn();
const originalFetch = globalThis.fetch;
globalThis.fetch = fetchMock as unknown as typeof fetch;

afterEach(() => {
  fetchMock.mockReset();
});

// Restored for anything that runs after this file in the same process — Bun
// shares one across files. In `afterAll` rather than at the foot of the module:
// top-level code runs at IMPORT time, so a restore down there would undo the
// stub before a single test had run, and five of these would quietly reach the
// real network.
afterAll(() => {
  globalThis.fetch = originalFetch;
});

/** The last request the check made, for asserting what it presented. */
function sent(): { url: string; headers: Record<string, string> } {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
  return { url, headers: init.headers as Record<string, string> };
}

function answers(status: number): void {
  fetchMock.mockResolvedValue(new Response(null, { status }));
}

describe("what the check presents", () => {
  it("sends the credential as the session cookie, and no bearer", async () => {
    answers(200);

    await checkStaffSession("a-credential");

    // The same carrier `lib/server/api.ts` uses, so this asks the same question
    // the page's own reads will ask a moment later. The `Authorization` slot
    // belongs to the stateless token, which this application never holds.
    expect(sent().headers.cookie).toBe("staff_session=a-credential");
    expect(sent().headers).not.toHaveProperty("Authorization");
  });

  // FR-005c. Without it the API's throttling and its session list would see
  // this server rather than the browser, and every staff member in a deployment
  // would share one allowance.
  it("forwards the client's own address and the trace", async () => {
    answers(200);

    await checkStaffSession("a-credential", {
      forwardedFor: "203.0.113.9",
      traceparent: "00-abc-def-01",
    });

    expect(sent().headers["X-Forwarded-For"]).toBe("203.0.113.9");
    expect(sent().headers.traceparent).toBe("00-abc-def-01");
  });

  it("omits them when the request carried neither", async () => {
    answers(200);

    await checkStaffSession("a-credential");

    expect(sent().headers).not.toHaveProperty("X-Forwarded-For");
    expect(sent().headers).not.toHaveProperty("traceparent");
  });
});

describe("what it makes of the answer", () => {
  it("reads 200 as live", async () => {
    answers(200);
    expect(await checkStaffSession("a-credential")).toBe("live");
  });

  // The API's one answer for revoked, expired, deactivated, unknown and
  // malformed — deliberately indistinguishable (FR-029), and all five mean the
  // same thing here.
  it("reads 401 as ended", async () => {
    answers(401);
    expect(await checkStaffSession("a-credential")).toBe("ended");
  });

  /*
   * NOTHING ELSE SIGNS ANYBODY OUT.
   *
   * 403 says the session is LIVE and this route is not theirs, which would be a
   * seeding mistake rather than a revocation. 5xx says nothing at all. Reading
   * either as "ended" would sign every staff member out the moment the API
   * misbehaved, and it would present as sessions expiring early — a symptom
   * nobody would trace back to here.
   */
  it.each([403, 404, 429, 500, 502, 503])(
    "reads %i as unknown, and signs nobody out",
    async (status) => {
      answers(status);
      expect(await checkStaffSession("a-credential")).toBe("unknown");
    },
  );

  it("reads a transport failure as unknown", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await checkStaffSession("a-credential")).toBe("unknown");
  });

  // A hung API must not hang every staff navigation behind it. The timeout
  // surfaces as an abort, which is a transport failure like any other.
  it("reads a timeout as unknown", async () => {
    fetchMock.mockRejectedValue(new DOMException("aborted", "TimeoutError"));
    expect(await checkStaffSession("a-credential")).toBe("unknown");
  });
});

/*
WHAT `proxy.ts` DECIDES NOT TO ASK ABOUT.

The rules live there because they are about the REQUEST rather than the answer,
but they are the difference between one round trip per staff navigation and
several — and they were both learned the hard way, so they are written down
here beside the call they govern:

  * a SERVER ACTION is skipped. It POSTs to its own page's address, so it
    arrives at the gatekeeper like a navigation; redirecting one throws away
    what the person typed and replaces a refusal they can read with one they
    cannot (spec 026 FR-019b).

  * a PREFETCH is skipped. The App Router prefetches every `<Link>` it can see,
    so a console sidebar produces several per page. Each one was resolving the
    session — multiplying the calls and widening the window in which a page is
    painted but not yet interactive. Nothing is lost: a prefetch only fills the
    router cache, and the navigation that follows is checked.

  * NO CREDENTIAL is skipped, which is every sign-in screen and every
    signed-out visitor.

If one of those skips is ever removed, the acceptance suite reports it as
unrelated flakiness in whichever spec happens to click soonest after a `goto` —
which is how the prefetch case was found.
*/
describe("the calls that are never made", () => {
  it("is the whole cost: one fetch, and only when asked", async () => {
    answers(200);

    await checkStaffSession("a-credential");

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
