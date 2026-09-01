import { describe, expect, it } from "bun:test";

import { eventFormSchema } from "./event-form";

describe("eventFormSchema", () => {
  function validEvent() {
    return {
      name: "Jazz Night",
      slug: "jazz-night",
      description: "",
      venue: "Balai Sarbini",
      address: "Jl. Sudirman",
      startDate: "2026-09-01T19:00",
      endDate: "2026-09-01T23:00",
      bannerUrl: "",
      status: "DRAFT" as const,
    };
  }

  it("accepts a well-formed event", () => {
    expect(eventFormSchema.safeParse(validEvent()).success).toBe(true);
  });

  it("rejects a slug with spaces or capitals", () => {
    for (const slug of ["Jazz Night", "JAZZ", "jazz_night", "-jazz"]) {
      expect(eventFormSchema.safeParse({ ...validEvent(), slug }).success).toBe(
        false,
      );
    }
  });

  it("rejects an end date before the start date", () => {
    const result = eventFormSchema.safeParse({
      ...validEvent(),
      endDate: "2026-08-01T19:00",
    });

    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("endDate");
  });

  it("rejects an unknown status", () => {
    expect(
      eventFormSchema.safeParse({ ...validEvent(), status: "ARCHIVED" })
        .success,
    ).toBe(false);
  });

  it("accepts an empty banner URL but rejects a malformed one", () => {
    expect(
      eventFormSchema.safeParse({ ...validEvent(), bannerUrl: "" }).success,
    ).toBe(true);
    expect(
      eventFormSchema.safeParse({ ...validEvent(), bannerUrl: "not a url" })
        .success,
    ).toBe(false);
  });
});
