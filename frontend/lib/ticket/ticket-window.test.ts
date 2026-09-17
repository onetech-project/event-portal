import { describe, expect, it } from "bun:test";

import { toDateTimeLocal } from "@/lib/format";
import {
  formatDateTimeLocal,
  parseDateTimeLocal,
} from "@/lib/format/date-time-local";

import { windowRefusalSentence } from "./ticket-window";

// Built from the same conversions the form uses, so the expected text does not
// depend on the zone the suite runs in.
const EVENT = {
  start_date: "2026-09-01T02:23:00Z",
  end_date: "2026-09-24T02:23:00Z",
};
const opens = toDateTimeLocal(EVENT.start_date);
const closes = toDateTimeLocal(EVENT.end_date);
const show = (local: string) =>
  formatDateTimeLocal(parseDateTimeLocal(local)!, local.slice(11, 16));
const SENTENCE = `Must fall within the event: ${show(opens)} — ${show(closes)}`;

describe("windowRefusalSentence", () => {
  it("names the event's dates when an admission start precedes the event", () => {
    expect(
      windowRefusalSentence("eventStart", EVENT, {
        eventStart: "2026-08-31T09:00",
      }),
    ).toBe(SENTENCE);
  });

  it("names the event's dates when an admission end follows the event", () => {
    expect(
      windowRefusalSentence("eventEnd", EVENT, {
        eventEnd: "2026-09-30T09:00",
      }),
    ).toBe(SENTENCE);
  });

  it("names the event's dates when sales end after the event", () => {
    expect(
      windowRefusalSentence("salesEnd", EVENT, {
        salesEnd: "2026-09-30T09:00",
      }),
    ).toBe(SENTENCE);
  });

  // The form's own values sit inside the event it holds, so that event is stale
  // and the API's sentence is the honest one.
  it("defers to the API when the form's values fall inside the event it holds", () => {
    expect(
      windowRefusalSentence("eventStart", EVENT, { eventStart: opens }),
    ).toBeNull();
    expect(
      windowRefusalSentence("salesEnd", EVENT, { salesEnd: closes }),
    ).toBeNull();
  });

  it("defers to the API when it has nothing to compare", () => {
    expect(windowRefusalSentence("eventEnd", EVENT, {})).toBeNull();
    expect(
      windowRefusalSentence(
        "eventStart",
        { start_date: "", end_date: "" },
        { eventStart: "2026-08-31T09:00" },
      ),
    ).toBeNull();
  });
});
