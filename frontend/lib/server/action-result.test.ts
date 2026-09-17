import { describe, expect, it, mock } from "bun:test";

import { actionFailure, requireAdminSession } from "./action-result";
import { API_CODES, ApiError } from "./api";

const cookieStore = { get: mock() };
mock.module("next/headers", () => ({ cookies: async () => cookieStore }));

type EventForm = { name: string; startDate: string; bannerUrl: string };

describe("what a failed submission returns", () => {
  // FR-017 is structural now that React Hook Form owns the form: a rejection
  // leaves the values where they are, so nothing is sent back — and sending
  // them would put the user's input into a payload for no purpose.
  it("carries no copy of what was submitted", () => {
    for (const error of [
      new ApiError(400, API_CODES.validation, "invalid", { name: "taken" }),
      new ApiError(409, API_CODES.termsChanged, "changed"),
      new ApiError(500, API_CODES.internal, "boom"),
      new TypeError("not an ApiError at all"),
    ]) {
      expect(actionFailure<EventForm>(error)).not.toHaveProperty("values");
    }
  });

  // FR-016. The API answers in its own vocabulary; a message filed under a name
  // no input carries is a message nobody sees, and the submit looks inert.
  it("files field errors under the names the form submitted", () => {
    const error = new ApiError(400, API_CODES.validation, "invalid", {
      start_date: "The event must start in the future.",
      banner_url: "Enter a full web address for the banner.",
      name: "That name is already taken.",
    });

    const state = actionFailure<EventForm>(error, {
      start_date: "startDate",
      banner_url: "bannerUrl",
    });

    expect(state.fieldErrors).toEqual({
      startDate: "The event must start in the future.",
      bannerUrl: "Enter a full web address for the banner.",
      name: "That name is already taken.",
    });
  });

  // The 2026-09-17 defect's other half (FR-016a). A map holding CONTEXT — the
  // parent event's dates — became "field errors" no input could show. Skipping
  // what is not a sentence costs nothing: the message is still there.
  it("does not treat a timestamp or a figure as a field message", () => {
    const error = new ApiError(
      400,
      API_CODES.validation,
      "Outside the event.",
      {
        event_start_date: "2026-09-01T09:23:00+07:00",
        quota: "12",
        name: "A name is required.",
      },
    );

    expect(actionFailure<EventForm>(error).fieldErrors).toEqual({
      name: "A name is required.",
    });
  });

  // FR-016b. The message is carried BESIDE the field map. Dropping it is how a
  // refusal filed under a name no input had left a form showing nothing.
  it("carries the message beside field errors", () => {
    const error = new ApiError(
      400,
      API_CODES.validation,
      "Some fields are missing or invalid.",
      { event_start: "Must fall within the event's own dates." },
    );

    const state = actionFailure(error);

    expect(state.fieldErrors).toEqual({
      event_start: "Must fall within the event's own dates.",
    });
    expect(state.message).toBe("Some fields are missing or invalid.");
  });

  // Otherwise the form re-renders unchanged and the click looks like it did
  // nothing at all.
  it("falls back to the message when a validation failure names no fields", () => {
    const error = new ApiError(
      400,
      API_CODES.validation,
      "Invalid request.",
      null,
    );

    const state = actionFailure<EventForm>(error);

    expect(state.fieldErrors).toBeUndefined();
    expect(state.message).toBe("Invalid request.");
  });

  // FR-019. "This event has orders against it" is actionable; the admin learns
  // they are being protected rather than that the button is broken.
  it("repeats a business refusal in the API's own words", () => {
    const error = new ApiError(
      409,
      API_CODES.termsChanged,
      "The terms changed while you were reading them.",
    );

    expect(actionFailure(error).message).toBe(
      "The terms changed while you were reading them.",
    );
  });

  // The other half of FR-019, and the one that is easy to get wrong by being
  // helpful: an internal failure describes the system's problem, not the
  // reader's, and pasting it into the interface tells the world more than it
  // should while helping nobody.
  it.each([
    ["an internal error", API_CODES.internal, "sql: connection refused"],
    ["a gateway failure", API_CODES.paymentInitiationFailed, "upstream 503"],
  ])("does not surface %s", (_label, code, message) => {
    const state = actionFailure(new ApiError(500, code, message));

    expect(state.message).toBe("Something went wrong. Please try again.");
    expect(state.message).not.toContain(message);
  });

  it("handles something that is not an ApiError at all", () => {
    const state = actionFailure(new TypeError("undefined is not a function"));

    expect(state).toMatchObject({
      status: "error",
      message: "Something went wrong. Please try again.",
    });
  });
});

// Spec 026 FR-019a/FR-019b, 2026-09-17. Each was reaching the reader as the
// generic line: four because the API never registered their numbers, one
// because it borrowed another's, and FORBIDDEN because nobody had listed it.
describe("the refusals registered on 2026-09-17", () => {
  it.each([
    [
      400,
      API_CODES.slugNotUnique,
      'The slug "x" is already used by another event.',
    ],
    [400, API_CODES.orderNotPaid, "Only a paid order has tickets to resend."],
    [
      409,
      API_CODES.packageCompositionLocked,
      'This ticket type cannot become registration-only while it is part of package "Bundle". Remove it from the package first.',
    ],
    [
      409,
      API_CODES.leaderboardAccountTaken,
      "Another account is already the one the leaderboard uses. Turn that one off first.",
    ],
    [401, API_CODES.invalidCredentials, "Those sign-in details are incorrect."],
    [403, API_CODES.forbidden, "You do not have access to this."],
  ])("repeats %i/%i in the API's own words", (status, code, message) => {
    expect(actionFailure(new ApiError(status, code, message)).message).toBe(
      message,
    );
  });
});

describe("authorising the action itself", () => {
  // FR-006e. Being rendered onto an authenticated page authorises nothing — an
  // action is reachable by a direct POST, and the gatekeeper only ever decided
  // whether a page was produced.
  it("refuses when there is no session", async () => {
    cookieStore.get.mockReturnValue(undefined);

    await expect(requireAdminSession()).rejects.toMatchObject({
      status: 401,
      code: API_CODES.unauthorized,
    });
  });

  it("returns the credential when there is one", async () => {
    cookieStore.get.mockReturnValue({ value: "jwt-abc" });

    await expect(requireAdminSession()).resolves.toBe("jwt-abc");
  });
});

// Spec 029: the visitor surface's refusals are written for the visitor, and the
// spec fixes their words, so every one must reach the screen verbatim.
describe("the visitor surface's refusals", () => {
  it.each([
    [
      404,
      API_CODES.visitorNotRegistered,
      "Email address not registered. Please contact the organizing committee if you're already registered.",
    ],
    [409, API_CODES.usernameTaken, "This username is already taken."],
    [
      409,
      API_CODES.storyDailyLimitReached,
      "Daily submission limit reached. You can submit again tomorrow.",
    ],
    [
      409,
      API_CODES.storyAlreadySubmitted,
      "This Instagram Story has already been submitted.",
    ],
    [400, API_CODES.storyProofMissing, "Please upload the required proof."],
    [
      409,
      API_CODES.storySubmissionsOff,
      "Story submissions are closed for this event.",
    ],
    [
      409,
      API_CODES.submissionAlreadyReversed,
      "That submission has already been deleted.",
    ],
    [
      503,
      API_CODES.objectStoreUnavailable,
      "Uploads are unavailable right now. Please try again in a few minutes.",
    ],
    [
      503,
      API_CODES.visitorSurfaceUnavailable,
      "The challenge is unavailable right now. Please try again later.",
    ],
  ])("repeats %i %i in the API's own words", (status, code, message) => {
    expect(actionFailure(new ApiError(status, code, message)).message).toBe(
      message,
    );
  });
});
