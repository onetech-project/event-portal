import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";
import { queryKeys } from "@/lib/query-key";

import { API_CODES, ApiError } from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());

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

vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { saveTicketType, deleteTicketType } = await import("./save-ticket-type");

function validTicketType() {
  return {
    name: "Regular",
    description: "",
    price: "150000",
    quota: 100,
    salesStart: "2026-07-01T00:00",
    salesEnd: "2026-08-31T00:00",
    eventStart: "2026-09-01T09:00",
    eventEnd: "2026-09-01T23:00",
    // Sent on every write; an update is a full replace on the server, so a body
    // that omitted it would hand the decision back to the default (spec 022).
    isVisible: true,
  };
}

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ id: "tt-1" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("saveTicketType", () => {
  it("posts a new type and refreshes the event", async () => {
    const result = await saveTicketType(
      "evt-1",
      "super-admin",
      validTicketType(),
    );

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [
        queryKeys.adminTicketTypes("evt-1"),
        queryKeys.adminEvent("evt-1"),
      ],
    });
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/ticket-types",
      expect.objectContaining({ method: "POST" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events/evt-1");
  });

  it("PUTs to the type's own address when updating", async () => {
    await saveTicketType("evt-1", "super-admin", validTicketType(), "tt-1");

    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/ticket-types/tt-1",
      expect.objectContaining({ method: "PUT" }),
    );
  });

  /**
   * `quota` is REMAINING quota, never an original allocation — the same live
   * counter guest checkout decrements. Zero means sold out, which is a value
   * an admin may legitimately set, not an error to reject.
   */
  it("accepts a zero quota and sends it as entered", async () => {
    const result = await saveTicketType("evt-1", "super-admin", {
      ...validTicketType(),
      quota: 0,
    });

    expect(result.status).toBe("success");
    expect(adminFetch.mock.calls[0][1].body.quota).toBe(0);
  });

  it("refuses a negative quota without reaching the API", async () => {
    const result = await saveTicketType("evt-1", "super-admin", {
      ...validTicketType(),
      quota: -1,
    });

    expect(result.fieldErrors?.quota).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  // Sent even when blank, so clearing the box clears the stored remark; the
  // server normalises whitespace-only input back to null.
  it("sends a cleared description rather than omitting it", async () => {
    await saveTicketType("evt-1", "super-admin", {
      ...validTicketType(),
      description: "",
    });

    expect(adminFetch.mock.calls[0][1].body).toHaveProperty("description", "");
  });

  it("refuses a sales window that ends before it starts", async () => {
    const result = await saveTicketType("evt-1", "super-admin", {
      ...validTicketType(),
      salesEnd: "2026-06-01T00:00",
    });

    expect(result.fieldErrors?.salesEnd).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses with no event to add to", async () => {
    const result = await saveTicketType("", "super-admin", validTicketType());

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await saveTicketType(
      "evt-1",
      "super-admin",
      validTicketType(),
    );

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });
});

describe("an API rejection", () => {
  // FR-016: `sales_start` is the API's name; `salesStart` is the input's. A
  // message under the wrong key is a message nobody sees.
  it("maps the API's field names onto the form's", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Validation failed.", {
        sales_start: "Must fall inside the event.",
        event_end: "Must not precede the event start.",
      }),
    );

    const result = await saveTicketType(
      "evt-1",
      "super-admin",
      validTicketType(),
    );

    expect(result.fieldErrors).toEqual({
      salesStart: "Must fall inside the event.",
      eventEnd: "Must not precede the event start.",
    });
  });

  it("says something when a validation failure names no field", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        400,
        API_CODES.validation,
        "The window is outside the event.",
      ),
    );

    const result = await saveTicketType(
      "evt-1",
      "super-admin",
      validTicketType(),
    );

    // Otherwise the form re-renders unchanged and looks like the click did
    // nothing at all.
    expect(result.message).toBe("The window is outside the event.");
  });
});

describe("deleteTicketType", () => {
  it("deletes and refreshes the event", async () => {
    const result = await deleteTicketType("evt-1", "tt-1", "super-admin");

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [
        queryKeys.adminTicketTypes("evt-1"),
        queryKeys.adminEvent("evt-1"),
      ],
    });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/ticket-types/tt-1", {
      method: "DELETE",
    });
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events/evt-1");
  });

  it("repeats the API's reason when orders block the deletion", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(
        409,
        API_CODES.notFound,
        "Orders reference this ticket type.",
      ),
    );

    const result = await deleteTicketType("evt-1", "tt-1", "super-admin");

    expect(result.message).toBe("Orders reference this ticket type.");
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    await deleteTicketType("evt-1", "tt-1", "super-admin");

    expect(adminFetch).not.toHaveBeenCalled();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE WORKSPACE PICKS THE ROUTE (spec 027 FR-245).
   *
   * This control lives on a panel BOTH workspaces mount. An event Admin holds
   * `DELETE /admin/ticket-types/:id` and not the Super Admin's, so a hard-coded
   * `/super-admin` path gives every Admin a button that always 403s — and
   * `auth.Authorize` fails CLOSED, so nothing about the failure explains itself.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("sends an event Admin's delete to the Admin route", async () => {
    await deleteTicketType("evt-1", "tt-1", "admin");

    expect(adminFetch).toHaveBeenCalledWith("/admin/ticket-types/tt-1", {
      method: "DELETE",
    });
  });
});
