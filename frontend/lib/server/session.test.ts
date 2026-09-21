import { describe, expect, it } from "vitest";
import { restoreAll, stubEnv } from "@/lib/test/globals";

import type { LoginResponse } from "@/types/admin/session";

import {
  sessionCookieOptions,
  sessionCookieWrites,
  sessionMaxAge,
} from "./session";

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

/**
 * What a sign-in stores (spec 030 FR-023, contracts/frontend.md §1).
 *
 * The arithmetic above proves one expiry is read correctly. These prove the
 * right set of cookies carries it — and there is only ONE expiry now. The
 * withdrawn design had two, days apart, and this block existed largely to keep
 * the access cookie and the label cookies from drifting to different ends.
 */
describe("sessionCookieWrites", () => {
  const now = Date.parse("2026-09-18T12:00:00Z");
  const sessionExpiry = "2026-09-25T12:00:00Z"; // 7 days: the sliding default

  const signIn: LoginResponse = {
    session_token: "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWo",
    expires_at: sessionExpiry,
    actor: {
      user_id: "u1",
      display_name: "Ada",
      role: "Admin",
      scope_kind: "EVENT",
      event_id: "e1",
      tenant_id: null,
      booth_id: null,
      brand_primary_color: "#112233",
      organisation_name: "Booth Vape Saber",
    },
  };

  const written = (session: LoginResponse, workspace?: string | null) =>
    Object.fromEntries(
      sessionCookieWrites(session, workspace, now).set.map((c) => [c.name, c]),
    );

  it("stores ONE credential, for the session's whole lifetime", () => {
    const cookies = written(signIn, "/admin");

    expect(cookies.staff_session).toMatchObject({
      value: signIn.session_token,
      maxAge: 7 * 24 * 3600,
    });
    // There is no second credential to store. A jar holding one from the
    // withdrawn design is cleared below rather than topped up.
    expect(cookies.staff_refresh).toBeUndefined();
  });

  /*
   * One end for everything. The labels used to need their own lifetime because
   * the credential's was minutes and theirs was days; with one credential
   * lasting as long as the session, a difference between them could only be a
   * mistake — and the mistake it would produce is the workspace hint vanishing
   * mid-shift, which is what the gatekeeper uses to refuse another role's
   * workspace.
   */
  it("gives every cookie the session's lifetime", () => {
    const cookies = written(signIn, "/admin");

    for (const name of [
      "staff_session",
      "staff_workspace",
      "staff_brand",
      "staff_org",
    ]) {
      expect(cookies[name]?.maxAge).toBe(7 * 24 * 3600);
    }
  });

  it("marks when the session ends, so an expiry can still be explained", () => {
    const marker = written(signIn, "/admin").staff_session_expiry;

    expect(marker?.value).toBe(sessionExpiry);
    // Outlives the session by a month: someone back from leave still gets told
    // why they are being asked to sign in.
    expect(marker?.maxAge).toBe(7 * 24 * 3600 + 30 * 24 * 3600);
  });

  /*
   * A jar can still hold a `staff_refresh` from a sign-in made during the
   * withdrawn design. No deployment will ever accept it again, and leaving it
   * there means attaching a dead credential to every request.
   */
  it("clears a refresh cookie left over from the withdrawn design", () => {
    expect(sessionCookieWrites(signIn, "/admin", now).remove).toContain(
      "staff_refresh",
    );
  });

  it("omits labels the actor does not carry", () => {
    const cookies = written(
      {
        ...signIn,
        actor: {
          ...signIn.actor!,
          brand_primary_color: null,
          organisation_name: null,
        },
      },
      null,
    );

    expect(cookies.staff_brand).toBeUndefined();
    expect(cookies.staff_org).toBeUndefined();
    expect(cookies.staff_workspace).toBeUndefined();
    expect(cookies.staff_session).toBeDefined();
  });
});
