import { describe, expect, it } from "bun:test";

import { accessibleName } from "./parameter-name";

/**
 * The last line of defence against an anonymous filter control (FR-183).
 *
 * `label` is optional on both `SearchParamSelect` and `SearchParamInput`, so
 * something has to name the control when a caller omits it. These are the exact
 * parameters in the console today, plus the shapes a future one could take.
 */
describe("accessibleName", () => {
  it("names the axis a filter's parameter describes", () => {
    expect(accessibleName("status")).toBe("Status");
  });

  it("drops a trailing _id — the control filters by event, not by id", () => {
    expect(accessibleName("event_id")).toBe("Event");
  });

  it("reads separators as spaces", () => {
    expect(accessibleName("visitor_email")).toBe("Visitor email");
    expect(accessibleName("ticket-type")).toBe("Ticket type");
  });

  it("leaves an already-capitalised name alone", () => {
    expect(accessibleName("Query")).toBe("Query");
  });

  it("survives a parameter that is nothing but a separator", () => {
    // Not a name anyone should pass, and not worth a crash either: an empty
    // string is a control with no accessible name, which the browser at least
    // reports, rather than a render that throws.
    expect(accessibleName("_")).toBe("");
  });
});
