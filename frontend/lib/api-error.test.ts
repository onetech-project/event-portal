import { describe, expect, it } from "bun:test";

import { isMissing } from "./api-error";
import { ApiError as ClientApiError } from "./api-client";
import { ApiError as ServerApiError } from "./server/api";

/**
 * One classification, two error classes (frontend-architecture-refactor FR-026d).
 *
 * The point of this test is the pair below: an `instanceof` implementation
 * would pass for whichever class it was written against and quietly answer
 * `false` for the other, rendering a dead end as an outage.
 */
describe("isMissing", () => {
  it("recognises a not-found from the server wrapper", () => {
    expect(isMissing(new ServerApiError(404, 404001, "Order not found."))).toBe(
      true,
    );
  });

  it("recognises a not-found from the browser helper", () => {
    expect(isMissing(new ClientApiError(404, 404001, "Order not found."))).toBe(
      true,
    );
  });

  it("recognises the envelope code even under a different status", () => {
    // The API answers some absences 200-with-code; the code is the contract.
    expect(isMissing(new ServerApiError(400, 404001, "Not found."))).toBe(true);
  });

  it("does not treat a failure as an absence", () => {
    expect(isMissing(new ServerApiError(500, 500000, "Upstream down."))).toBe(
      false,
    );
    // status 0 is a transport failure — no answer at all, which is the case
    // most likely to be mistaken for one.
    expect(isMissing(new ServerApiError(0, 503000, "Network error."))).toBe(
      false,
    );
  });

  it("does not throw on something that is not an error at all", () => {
    expect(isMissing(null)).toBe(false);
    expect(isMissing("nope")).toBe(false);
    expect(isMissing(undefined)).toBe(false);
  });
});
