import { describe, expect, it } from "bun:test";
import { restoreAll, stubEnv } from "@/lib/test/globals";

import { sessionCookieOptions, sessionMaxAge } from "./session";

/**
 * The expiry arithmetic (frontend-architecture-refactor T044).
 *
 * The API composes `expires_at` as `time.Now().Add(ttl)` with no timezone
 * normalisation — unlike neighbouring code, which does — so it is serialised
 * carrying the API host's offset rather than as a `Z` instant. Every case below
 * describes the same moment; the point is that all of them agree.
 */
describe("sessionMaxAge", () => {
  const now = Date.parse("2026-08-13T12:00:00Z");

  it.each([
    ["UTC", "2026-08-13T13:00:00Z"],
    ["the API host's offset", "2026-08-13T20:00:00+07:00"],
    ["a western offset", "2026-08-13T08:00:00-05:00"],
    ["fractional seconds", "2026-08-13T13:00:00.123456789Z"],
  ])("reads one hour from an expiry expressed in %s", (_label, expiresAt) => {
    expect(sessionMaxAge(expiresAt, now)).toBe(3600);
  });

  // The trap this guards. Treating "2026-08-13T20:00:00+07:00" as if it ended in
  // Z gives eight hours instead of one — wrong by the host's whole offset, and
  // in the direction that keeps a dead credential alive rather than the one that
  // would be noticed immediately.
  it("does not read the local clock time as UTC", () => {
    expect(sessionMaxAge("2026-08-13T20:00:00+07:00", now)).not.toBe(8 * 3600);
  });

  it("clamps an expiry already in the past to zero", () => {
    expect(sessionMaxAge("2026-08-13T11:00:00Z", now)).toBe(0);
  });

  it("treats an unparseable expiry as already over", () => {
    expect(sessionMaxAge("not a date", now)).toBe(0);
  });

  it("defaults to the current time", () => {
    const anHourOut = new Date(Date.now() + 3_600_000).toISOString();

    expect(sessionMaxAge(anHourOut)).toBeGreaterThan(3590);
    expect(sessionMaxAge(anHourOut)).toBeLessThanOrEqual(3600);
  });
});

describe("the cookie's attributes", () => {
  it("is unreadable by page script and withheld from cross-site writes", () => {
    expect(sessionCookieOptions(3600)).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 3600,
    });
  });

  /**
   * `secure` cannot be unconditional — local development is plain HTTP, where a
   * Secure cookie is simply discarded and the console becomes unusable.
   *
   * Asserted here because the acceptance suite CANNOT catch a mistake in it:
   * Chromium exempts localhost from the Secure requirement, so a wrongly
   * unconditional flag passes every local run and fails only against a real
   * hostname.
   */
  it("is Secure only where the transport is", () => {
    const original = process.env.NODE_ENV;
    try {
      stubEnv("NODE_ENV", "production");
      expect(sessionCookieOptions(3600).secure).toBe(true);

      stubEnv("NODE_ENV", "development");
      expect(sessionCookieOptions(3600).secure).toBe(false);
    } finally {
      // The stub ledger is unwound by the preload's `afterEach`, so this asserts
      // restoration by doing it here rather than by reading a value that has not
      // been restored yet. The intent is unchanged: this test leaks no NODE_ENV.
      restoreAll();
      expect(process.env.NODE_ENV).toBe(original);
    }
  });
});
