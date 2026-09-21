import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    adminFetch: (...args: unknown[]) => adminFetch(...args),
  };
});

vi.mock("@/lib/server/session", () => ({
  readSessionToken: () => readSessionToken(),
}));

const { saveBooth, saveTenant } = await import("./organisation");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ id: "t-1" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
});

describe("saveTenant", () => {
  it("creates with POST and updates with PATCH", async () => {
    await saveTenant({ name: "Kopi", code: "kopi" });
    expect(adminFetch.mock.calls[0][0]).toBe("/admin/tenants");
    expect(adminFetch.mock.calls[0][1].method).toBe("POST");

    adminFetch.mockClear();
    await saveTenant({ id: "t-1", name: "Kopi", code: "kopi" });
    expect(adminFetch.mock.calls[0][0]).toBe("/admin/tenants/t-1");
    // PATCH, not PUT: a field left out means "leave it alone", and PUT would
    // say the opposite.
    expect(adminFetch.mock.calls[0][1].method).toBe("PATCH");
  });

  /**
   * FR-030/FR-044: an admin is confined to their own event.
   *
   * The confinement is the API's — it takes the event from the session. This
   * asserts the client offers no way to argue: there is no event field on the
   * request, so a compromised or careless caller has nothing to name.
   */
  it("never names an event", async () => {
    await saveTenant({ name: "Kopi", code: "kopi" });

    expect(Object.keys(adminFetch.mock.calls[0][1].body)).not.toContain(
      "event_id",
    );
    expect(adminFetch.mock.calls[0][0]).not.toContain("event");
  });

  it("escapes the id on its way into the path", async () => {
    await saveTenant({ id: "a/b", name: "Kopi", code: "kopi" });
    expect(adminFetch.mock.calls[0][0]).toBe("/admin/tenants/a%2Fb");
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);
    const result = await saveTenant({ name: "Kopi", code: "kopi" });

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});

describe("saveBooth", () => {
  const body = () =>
    adminFetch.mock.calls[0][1].body as Record<string, unknown>;

  /**
   * THE DISTINCTION THIS WHOLE FUNCTION EXISTS FOR (FR-070, FR-123).
   *
   * `undefined` means "leave it alone"; `null` means "clear it back to
   * inheriting the event". The API reads presence from the raw body, so the
   * difference has to survive serialisation — a field that is omitted and a
   * field that is `null` are two different instructions, and collapsing them
   * makes a booth unable to return to following the event.
   */
  it("omits an untouched override and SENDS an explicit null", async () => {
    await saveBooth({ name: "Ring Toss" });
    expect(body()).not.toHaveProperty("award_override");
    expect(body()).not.toHaveProperty("award_period");

    adminFetch.mockClear();
    await saveBooth({
      name: "Ring Toss",
      awardOverride: null,
      awardPeriod: null,
    });
    expect(body()).toHaveProperty("award_override", null);
    expect(body()).toHaveProperty("award_period", null);
  });

  /**
   * FR-188, asserted on the WIRE rather than on the dialog.
   *
   * The Create dialog has no code field, but a screen with no input is not the
   * guarantee — a service that still sent one would make the API's generated
   * code a lie the moment a caller supplied its own. The API ignores what it is
   * sent; this makes sure nothing is.
   */
  it("never sends a code — the API generates it", async () => {
    await saveBooth({ name: "Ring Toss" });
    expect(body()).not.toHaveProperty("code");

    adminFetch.mockClear();
    await saveBooth({ id: "b-1", name: "Ring Toss" });
    expect(body()).not.toHaveProperty("code");
  });

  it("carries the limit mode, the number and the period", async () => {
    await saveBooth({
      name: "Ring Toss",
      limitMode: "FIXED",
      awardLimit: 5,
      awardPeriod: "DAY",
    });

    expect(body()).toMatchObject({
      award_limit_mode: "FIXED",
      award_limit: 5,
      award_period: "DAY",
    });
  });

  // A refusal that names the offending field must survive to the form, or the
  // admin sees a banner naming none of them.
  it("passes a validation refusal through", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Refused.", {
        award_limit: "Set a limit of at least 1, or choose unlimited.",
      }),
    );

    const result = await saveBooth({ name: "Ring Toss" });

    expect(result.status).toBe("error");
    expect(result.fieldErrors).toMatchObject({
      award_limit: "Set a limit of at least 1, or choose unlimited.",
    });
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);
    const result = await saveBooth({ name: "Ring Toss" });

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});
