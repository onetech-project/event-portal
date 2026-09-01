import { describe, expect, it } from "bun:test";

import { API_CODES, ApiError } from "./api-client";

/**
 * What is left of this module, and what left with the fetching.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The `apiFetch` tests are gone because `apiFetch` is (frontend-architecture-refactor FR-001,
 * FR-034a — their subject moved rather than their coverage being dropped).
 *
 * Everything they asserted — envelope unwrapping, error mapping, the transport
 * failure, the 204, the body serialisation — is asserted against
 * `lib/server/api.ts`, which is now the only module that addresses the ticketing
 * API. This side keeps the vocabulary and nothing else.
 * ─────────────────────────────────────────────────────────────────────────────
 */
describe("the error contract the browser still needs", () => {
  it("carries the numeric code, the status and any detail payload", () => {
    const error = new ApiError(409, API_CODES.termsChanged, "changed", {
      version: 4,
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ApiError");
    expect(error.status).toBe(409);
    expect(error.code).toBe(API_CODES.termsChanged);
    expect(error.message).toBe("changed");
    expect(error.data).toEqual({ version: 4 });
  });

  it("defaults its detail payload to null rather than undefined", () => {
    // Callers test it with `typeof data === "object" && data !== null`, which
    // undefined would pass through as "no fields named" rather than "none sent".
    expect(new ApiError(500, API_CODES.internal, "boom").data).toBeNull();
  });

  // Status 0 is the transport failure — the server never answered — and the
  // registry gives it its own code so a caller can tell it from an HTTP error.
  it("reserves a code for a call that never reached anything", () => {
    expect(API_CODES.network).toBe(0);
  });

  it("keeps the codes the guest journey branches on", () => {
    expect(API_CODES).toMatchObject({
      success: 200000,
      validation: 400001,
      insufficientQuota: 400002,
      termsNotAccepted: 400003,
      unauthorized: 401001,
      notFound: 404001,
      termsNotAuthored: 404002,
      termsChanged: 409002,
      termsNotRecorded: 409003,
      paymentAlreadyStarted: 409004,
      orderExpired: 410001,
      rateLimited: 429001,
    });
  });
});
