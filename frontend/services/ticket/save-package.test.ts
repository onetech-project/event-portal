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

const { savePackage, deletePackage } = await import("./save-package");

const TICKET_TYPE_A = "0195f2a1-0000-7000-8000-000000000001";
const TICKET_TYPE_B = "0195f2a1-0000-7000-8000-000000000002";

function validPackage() {
  return {
    name: "Weekend Pass",
    description: "",
    price: "250000",
    salesStart: "2026-07-01T00:00",
    salesEnd: "2026-08-31T00:00",
    isActive: true,
    components: [
      { ticketTypeId: TICKET_TYPE_A, quantity: 2 },
      { ticketTypeId: TICKET_TYPE_B, quantity: 1 },
    ],
  };
}

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ id: "pkg-1" });
  readSessionToken.mockReset().mockResolvedValue("jwt-abc");
  revalidatePath.mockReset();
});

describe("savePackage", () => {
  it("posts a new package and refreshes the event", async () => {
    const result = await savePackage("evt-1", "super-admin", validPackage());

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [
        queryKeys.adminPackages("evt-1"),
        queryKeys.adminEvent("evt-1"),
      ],
    });
    expect(adminFetch).toHaveBeenCalledWith(
      "/super-admin/packages",
      expect.objectContaining({ method: "POST" }),
    );
    expect(revalidatePath).toHaveBeenCalledWith("/super-admin/events/evt-1");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE COMPONENT'S OWN QUANTITY REACHES THE API (spec 027 FR-249).
   *
   * This used to send `quantity_per_unit: 1` for every component, hard-coded,
   * on the reasoning that "a bundle grants exactly one of each constituent per
   * unit". `package_tickets.quantity` has always existed with
   * `CHECK (quantity > 0)`, so a two-adult package was expressible in the
   * database and NOT through the console — and editing such a row here rewrote
   * it to 1, with the loss surfacing only when the seats were consumed.
   *
   * The fixture deliberately carries a 2 AND a 1: a mapping that sent the first
   * component's quantity for all of them would pass a uniform fixture.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("sends each constituent's own quantity", async () => {
    await savePackage("evt-1", "super-admin", validPackage());

    expect(adminFetch.mock.calls[0][1].body.components).toEqual([
      { ticket_type_id: TICKET_TYPE_A, quantity_per_unit: 2 },
      { ticket_type_id: TICKET_TYPE_B, quantity_per_unit: 1 },
    ]);
  });

  // A bundle owns no inventory: what it can sell is derived per request from
  // its constituents' remaining quota, so there is nothing to send.
  it("sends no quota of its own", async () => {
    await savePackage("evt-1", "super-admin", validPackage());

    expect(adminFetch.mock.calls[0][1].body).not.toHaveProperty("quota");
  });

  it("refuses a bundle with no constituents", async () => {
    const result = await savePackage("evt-1", "super-admin", {
      ...validPackage(),
      components: [],
    });

    expect(result.fieldErrors?.components).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses a constituent that is not an identifier", async () => {
    const result = await savePackage("evt-1", "super-admin", {
      ...validPackage(),
      components: [{ ticketTypeId: "not-a-uuid", quantity: 1 }],
    });

    expect(result.fieldErrors?.components).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  /**
   * The column carries `CHECK (quantity > 0)`, so zero is refused HERE rather
   * than reaching a database that would refuse it with a constraint name.
   */
  it("refuses a constituent quantity below one", async () => {
    const result = await savePackage("evt-1", "super-admin", {
      ...validPackage(),
      components: [
        { ticketTypeId: "0195f2a1-0000-7000-8000-000000000001", quantity: 0 },
      ],
    });

    expect(result.fieldErrors?.components).toBeTruthy();
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses with no event to add to", async () => {
    const result = await savePackage("", "super-admin", validPackage());

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    const result = await savePackage("evt-1", "super-admin", validPackage());

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("maps the API's field names onto the form's", async () => {
    adminFetch.mockRejectedValue(
      new ApiError(400, API_CODES.validation, "Validation failed.", {
        sales_end: "Must fall inside the event.",
        is_active: "Cannot activate an empty bundle.",
      }),
    );

    const result = await savePackage("evt-1", "super-admin", validPackage());

    expect(result.fieldErrors).toEqual({
      salesEnd: "Must fall inside the event.",
      isActive: "Cannot activate an empty bundle.",
    });
  });
});

describe("deletePackage", () => {
  it("deletes and refreshes the event", async () => {
    const result = await deletePackage("evt-1", "pkg-1", "super-admin");

    // The write names what it changed; the browser applies it (FR-005b-i).
    expect(result).toEqual({
      status: "success",
      invalidates: [
        queryKeys.adminPackages("evt-1"),
        queryKeys.adminEvent("evt-1"),
      ],
    });
    expect(adminFetch).toHaveBeenCalledWith("/super-admin/packages/pkg-1", {
      method: "DELETE",
    });
  });

  it("refuses with no identifier", async () => {
    const result = await deletePackage("evt-1", "", "super-admin");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
  });

  it("refuses without a session, before reaching the API", async () => {
    readSessionToken.mockResolvedValue(undefined);

    await deletePackage("evt-1", "pkg-1", "super-admin");

    expect(adminFetch).not.toHaveBeenCalled();
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════════
   * THE WORKSPACE PICKS THE ROUTE (spec 027 FR-245).
   *
   * This control lives on a panel BOTH workspaces mount. An event Admin holds
   * `DELETE /admin/packages/:id` and not the Super Admin's, so a hard-coded
   * `/super-admin` path gives every Admin a button that always 403s — and
   * `auth.Authorize` fails CLOSED, so nothing about the failure explains itself.
   * ═══════════════════════════════════════════════════════════════════════════
   */
  it("sends an event Admin's delete to the Admin route", async () => {
    await deletePackage("evt-1", "pkg-1", "admin");

    expect(adminFetch).toHaveBeenCalledWith("/admin/packages/pkg-1", {
      method: "DELETE",
    });
  });
});
