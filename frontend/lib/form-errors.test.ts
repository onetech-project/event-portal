import { describe, expect, it } from "bun:test";

import { hasFieldErrors, splitFormErrors } from "./form-errors";

describe("splitFormErrors", () => {
  /**
   * The defect this exists for (2026-09-17). A ticket save was refused with its
   * errors under `event_start_date` and `event_end_date`, names no input
   * carries, and the form showed nothing at all.
   */
  it("keeps a field error under a name the form does not render, with the message", () => {
    const split = splitFormErrors(
      {
        status: "error",
        message: "Some fields are missing or invalid.",
        fieldErrors: {
          event_start_date: "Must fall within the event's own dates.",
        },
      },
      ["eventStart", "eventEnd"],
    );

    expect(split.placed).toEqual({});
    expect(split.unplaced).toEqual([
      "Some fields are missing or invalid.",
      "Must fall within the event's own dates.",
    ]);
  });

  it("places a field error under a rendered name, and leaves the message out", () => {
    const split = splitFormErrors(
      {
        status: "error",
        message: "Some fields are missing or invalid.",
        fieldErrors: { name: "A name is required." },
      },
      ["name"],
    );

    expect(split.placed).toEqual({ name: "A name is required." });
    expect(split.unplaced).toEqual([]);
  });

  it("shows the message when a refusal names no field at all", () => {
    const split = splitFormErrors(
      {
        status: "error",
        message: "The slug is already used by another event.",
      },
      ["slug"],
    );

    expect(split.unplaced).toEqual([
      "The slug is already used by another event.",
    ]);
  });

  it("shows the message beside a placed error when another one is unplaced", () => {
    const split = splitFormErrors(
      {
        status: "error",
        message: "Some fields are missing or invalid.",
        fieldErrors: {
          name: "A name is required.",
          code: "A code is required.",
        },
      },
      ["name"],
    );

    expect(split.placed).toEqual({ name: "A name is required." });
    expect(split.unplaced).toEqual([
      "Some fields are missing or invalid.",
      "A code is required.",
    ]);
  });

  it("claims paths beneath a rendered name, in either notation", () => {
    const split = splitFormErrors(
      {
        status: "error",
        fieldErrors: {
          "attendees.0.email": "Enter a valid email.",
          "attendees[1].phone": "Enter a phone number.",
        },
      },
      ["attendees"],
    );

    expect(split.placed).toEqual({
      "attendees.0.email": "Enter a valid email.",
      "attendees[1].phone": "Enter a phone number.",
    });
  });

  // `name` must not own `name_suffix`: a bare string prefix would place an error
  // on an input that has nothing to do with it.
  it("does not treat a longer name as a path beneath a shorter one", () => {
    const split = splitFormErrors(
      { status: "error", fieldErrors: { name_suffix: "Too long." } },
      ["name"],
    );

    expect(split.placed).toEqual({});
    expect(split.unplaced).toEqual(["Too long."]);
  });

  // Several API refusals repeat the field sentence as the message.
  it("shows an identical sentence once", () => {
    const sentence = "The leaderboard must start inside the event's own dates.";
    const split = splitFormErrors(
      { status: "error", message: sentence, fieldErrors: { from: sentence } },
      [],
    );

    expect(split.unplaced).toEqual([sentence]);
  });

  it("yields nothing for a success, or for no result", () => {
    expect(splitFormErrors({ status: "success" }, ["name"])).toEqual({
      placed: {},
      unplaced: [],
    });
    expect(splitFormErrors(null, ["name"])).toEqual({
      placed: {},
      unplaced: [],
    });
  });

  it("ignores an empty sentence rather than showing a blank line", () => {
    const split = splitFormErrors(
      { status: "error", message: "Refused.", fieldErrors: { name: "" } },
      [],
    );

    expect(split.unplaced).toEqual(["Refused."]);
  });
});

describe("hasFieldErrors", () => {
  it("is true only when some field error has a sentence", () => {
    expect(
      hasFieldErrors({ status: "error", fieldErrors: { name: "Required." } }),
    ).toBe(true);
    expect(hasFieldErrors({ status: "error", fieldErrors: { name: "" } })).toBe(
      false,
    );
    expect(hasFieldErrors({ status: "error", message: "Refused." })).toBe(
      false,
    );
    expect(hasFieldErrors(null)).toBe(false);
  });
});
