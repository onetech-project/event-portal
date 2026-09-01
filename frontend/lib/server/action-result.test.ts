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
      start_date: "must be in the future",
      banner_url: "must be a URL",
      name: "already taken",
    });

    const state = actionFailure<EventForm>(error, {
      start_date: "startDate",
      banner_url: "bannerUrl",
    });

    expect(state.fieldErrors).toEqual({
      startDate: "must be in the future",
      bannerUrl: "must be a URL",
      name: "already taken",
    });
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
