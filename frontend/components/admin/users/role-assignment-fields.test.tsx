import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ROLE_ADMIN,
  ROLE_GAME_MASTER,
  ROLE_GATE_KEEPER,
  ROLE_TENANT,
} from "@/lib/admin/roles";

import { RoleAssignmentFields } from "./role-assignment-fields";

/**
 * The Role & Access step (design nodes 1432-12785, 1432-14465).
 *
 * The NETWORK is stubbed rather than the hook: the rows this renders are the
 * subject — name over code, tinted when chosen — and mocking the hook would
 * replace the fetch-and-map under test with an assumption about it.
 */
const fetched = vi.fn();
const original = globalThis.fetch;

beforeEach(() => {
  fetched.mockClear();
  globalThis.fetch = ((path: string) => {
    fetched(path);
    return Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve([
          { id: "o1", name: "Trick Shot Zone", code: "01", event_name: "" },
          { id: "o2", name: "Custom Build Battle", code: "02", event_name: "" },
        ]),
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = original;
  cleanup();
});

function withQuery(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

function renderFields(
  over: Partial<Parameters<typeof RoleAssignmentFields>[0]> = {},
) {
  return withQuery(
    <RoleAssignmentFields
      superAdmin={false}
      roleID={null}
      tenantID=""
      boothID=""
      onRole={() => {}}
      onTenant={() => {}}
      onBooth={() => {}}
      {...over}
    />,
  );
}

const chip = (name: RegExp) => screen.getByRole("button", { name });

describe("RoleAssignmentFields", () => {
  /**
   * FR-202: the role is a row of CHIPS, not a select — five roles is a small
   * enough set to show whole, and showing them whole is what lets each one's
   * colour mean something.
   */
  it("offers the roles as chips carrying their own colour", async () => {
    renderFields({ roleID: ROLE_GAME_MASTER });

    expect(screen.queryByText("Choose a role")).toBeNull();
    // The CHOSEN chip wears the role's colour; the others stay neutral.
    expect(chip(/Game Master/).className).toContain("amber-500");
    expect(chip(/Tenant/).className).toContain("border-input");
  });

  it("reports the role a chip names", async () => {
    const onRole = vi.fn();
    renderFields({ onRole });

    await userEvent.click(chip(/Gate Keeper/));
    expect(onRole).toHaveBeenCalledWith(ROLE_GATE_KEEPER);
  });

  /**
   * FR-195: the second control appears only when the role has somewhere to go.
   * A booth picker shown to a Gate Keeper has no correct answer.
   */
  it("reveals no organisation list until a role that needs one is chosen", () => {
    renderFields();
    expect(screen.queryByLabelText("Search Tenants")).toBeNull();
    expect(screen.queryByLabelText("Search Booths")).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
  });

  it("reveals a tenant list for the Tenant role", async () => {
    renderFields({ roleID: ROLE_TENANT });
    expect(screen.getByLabelText("Search Tenants")).toBeTruthy();
    expect(await screen.findByText("Trick Shot Zone")).toBeTruthy();
  });

  it("reveals a booth list for the Game Master role", async () => {
    renderFields({ roleID: ROLE_GAME_MASTER });
    expect(screen.getByLabelText("Search Booths")).toBeTruthy();
    expect(await screen.findByText("Custom Build Battle")).toBeTruthy();
  });

  /**
   * The CODE under the name (design node 1432-12785). Two shops on one event may
   * trade under near-identical names, and a control showing only names could not
   * be used to choose between them.
   */
  it("names each organisation over its code", async () => {
    renderFields({ roleID: ROLE_TENANT });

    const row = (await screen.findByText("Trick Shot Zone")).closest("button");
    expect(row?.textContent).toBe("Trick Shot Zone01");
  });

  /** The chosen row is tinted in the role's colour, as the design draws it. */
  it("tints the chosen row in the role's colour", async () => {
    renderFields({ roleID: ROLE_TENANT, tenantID: "o1" });

    const chosen = (await screen.findByText("Trick Shot Zone")).closest(
      "button",
    );
    const other = screen.getByText("Custom Build Battle").closest("button");
    expect(chosen?.className).toContain("sky-500");
    expect(other?.className).toContain("border-input");
  });

  /** The caller needs the NAME for the Confirm step, not just the id. */
  it("reports the chosen organisation's id and name", async () => {
    const onTenant = vi.fn();
    renderFields({ roleID: ROLE_TENANT, onTenant });

    await userEvent.click(await screen.findByText("Trick Shot Zone"));
    expect(onTenant).toHaveBeenCalledWith("o1", "Trick Shot Zone");
  });

  /**
   * FR-005: an Admin is held on the EVENT. Asking which tenant would be asking a
   * question with no answer.
   */
  it("reveals nothing for an event-scoped role", () => {
    renderFields({ superAdmin: true, roleID: ROLE_ADMIN });
    expect(screen.queryByLabelText("Search Tenants")).toBeNull();
    expect(screen.queryByLabelText("Search Booths")).toBeNull();
  });

  /**
   * The event picker here is the SAME control as the roster's event filter, and
   * it must not be sized like one: the filter bar caps it at 10rem so a wrapping
   * row stays compact, which inside the dialog leaves a stub under a full width
   * label, truncating names there is room to show whole.
   */
  it("gives the super admin's event picker the dialog's full width", () => {
    renderFields({ superAdmin: true });

    const trigger = screen.getByText("Choose an event").closest("button");
    expect(trigger?.className).toContain("w-full");
    expect(trigger?.className).not.toContain("max-w-40");
  });

  /**
   * FR-203: a Super Admin's picker searches across every event, so it is usable
   * with none chosen — and says so on the wire by naming the wider surface.
   */
  it("asks the cross-event surface for a super admin with no event", async () => {
    renderFields({ superAdmin: true, roleID: ROLE_GAME_MASTER });

    await screen.findByText("Trick Shot Zone");
    /*
      NOT `calls[0]`: a Super Admin's surface now fetches the EVENTS list first,
      for the picker above the roles (FR-207). The organisation request is the
      one being asserted, so it is selected by path rather than by order.
    */
    const organisationCall = fetched.mock.calls
      .map((c) => String(c[0]))
      .find((url) => url.includes("/api/admin/booths"));
    const asked = new URLSearchParams(
      String(organisationCall).split("?")[1] ?? "",
    );
    expect(asked.get("scope")).toBe("super-admin");
  });

  /** An Admin needs no event either: the API takes theirs from the session. */
  it("asks the admin surface for an admin, who names no event", async () => {
    renderFields({ roleID: ROLE_TENANT });

    await screen.findByText("Trick Shot Zone");
    expect(String(fetched.mock.calls[0]?.[0])).toStartWith(
      "/api/admin/tenants",
    );
    expect(String(fetched.mock.calls[0]?.[0])).not.toContain("scope=");
  });
});
