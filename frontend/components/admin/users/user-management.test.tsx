import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { RoleCount, StaffPage, StaffRow } from "@/types/points/admin";

/*
  The list renders `ServerDataTable` (FR-183), whose pager and search read the
  address. jsdom has no app router, so without this every render throws
  "invariant expected app router to be mounted".
*/
mock.module("next/navigation", () => ({
  useRouter: () => ({ replace: mock(), push: mock(), refresh: mock() }),
  usePathname: () => "/admin/user-management",
  useSearchParams: () => new URLSearchParams(),
}));

const { UserManagement } = await import("./user-management");

afterEach(cleanup);

const ROLE_TENANT = 1;
const ROLE_GAME_MASTER = 2;
const ROLE_ADMIN = 3;
const ROLE_SUPER_ADMIN = 5;
// Deliberately never present in `cards` below: FR-202's always-show-0 rule is
// exactly about the role the server returns NO row for.

const member = (over: Partial<StaffRow> = {}): StaffRow => ({
  id: "u1",
  username: "budi_884201",
  email: "budi@example.com",
  phone: "+60 12-345 6789",
  display_name: "Budi Santoso",
  role_id: ROLE_TENANT,
  role_name: "Tenant",
  is_active: true,
  tenant_id: "t1",
  booth_id: null,
  assignment: "Kopi Kita",
  last_login_at: "2026-09-07T09:30:00Z",
  event_id: "e1",
  event_name: "JIVE Jakarta",
  can_edit: true,
  can_delete: true,
  ...over,
});

/*
  Deliberately NOT in the order the cards are drawn in. The server's ORDER BY is
  not the design's, and a fixture that happened to agree with the layout would
  pass whether or not this component imposes one (FR-202).
*/
const cards: RoleCount[] = [
  { role_id: ROLE_TENANT, role_name: "Tenant", active_accounts: 60 },
  { role_id: ROLE_GAME_MASTER, role_name: "Game Master", active_accounts: 28 },
  { role_id: ROLE_ADMIN, role_name: "Admin", active_accounts: 2 },
  { role_id: ROLE_SUPER_ADMIN, role_name: "Super Admin", active_accounts: 3 },
];

/**
 * The organisation pickers read through TanStack Query (FR-198), so a render
 * without a client throws "No QueryClient set". `retry: false` keeps a failed
 * fetch from re-running for the length of the test.
 */
function withQuery(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

function staffPage(
  items: StaffRow[],
  role_counts: RoleCount[] = cards,
): StaffPage {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: items.length > 0 ? 1 : 0,
    role_counts,
  };
}

/** One rendering of the roster, with every filter absent unless named. */
function roster(
  over: {
    scope?: "admin" | "super-admin";
    staff?: StaffPage;
    query?: string;
    status?: string;
    tenant?: string;
    booth?: string;
    event?: string;
  } = {},
) {
  const { scope = "admin", staff = staffPage([member()]), ...filters } = over;
  return withQuery(
    <UserManagement
      scope={scope}
      staff={staff}
      query={filters.query ?? ""}
      status={filters.status}
      tenant={filters.tenant}
      booth={filters.booth}
      event={filters.event}
    />,
  );
}

/** The filter row, read back in the order it was rendered in. */
function filterOrder(container: HTMLElement): string[] {
  return [...container.querySelectorAll("[data-filter]")].map(
    (node) => node.getAttribute("data-filter") ?? "",
  );
}

/** The summary cards' role names, in the order they were rendered in. */
function cardOrder(container: HTMLElement): string[] {
  const grid = container.querySelector('[data-slot="role-cards"]');
  return [...(grid?.querySelectorAll('[data-slot="card"]') ?? [])].map(
    (card) => card.querySelector("span")?.textContent?.trim() ?? "",
  );
}

describe("UserManagement", () => {
  it("renders the roster columns the design draws", () => {
    roster();

    expect(screen.getByText("Budi Santoso")).toBeTruthy();
    expect(screen.getByText("budi_884201")).toBeTruthy();
    expect(screen.getByText("Kopi Kita")).toBeTruthy();
    expect(screen.getByText("budi@example.com")).toBeTruthy();
  });

  /**
   * FR-202, design node 2210-4079: widest authority first. The fixture arrives
   * in a different order on purpose — the layout is this component's, not the
   * response's, and ordering by whatever `role_counts` contained would make it
   * depend on an ORDER BY nobody reading the component can see.
   */
  it("draws the summary cards in the design's order", () => {
    const { container } = roster({ scope: "super-admin" });

    expect(cardOrder(container)).toEqual([
      "Super Admin",
      "Admin",
      "Tenant",
      "Game Master",
      "Gate Keeper",
    ]);
  });

  /**
   * FR-202: a role with no accounts shows 0 rather than vanishing.
   *
   * The server counts with a `GROUP BY`, so a role nobody holds returns NO ROW.
   * Rendering only what came back made "this event has hired no gate keepers"
   * and "there is no such role here" the same picture — and the fixture omits
   * Gate Keeper precisely so this asserts the synthesised card, not a passed one.
   */
  it("shows a role nobody holds as 0 rather than omitting its card", () => {
    const { container } = roster();

    expect(cardOrder(container)).toContain("Gate Keeper");
    expect(screen.getByText("0")).toBeTruthy();
  });

  /**
   * FR-202: the column count follows the card count. Hardcoding four left the
   * Super Admin's fifth card alone on a second row, which reads as a data fault
   * rather than a layout one.
   */
  it("gives the grid as many columns as there are cards", () => {
    /*
      Asserted on the WIDEST breakpoint rather than a fixed class name: the
      smaller ones are free to step down (and do — five cards at `lg` are
      cramped), but the largest must equal the number of cards or the last one
      is stranded on a row of its own, which reads as a fault in the data.
    */
    const widest = (container: HTMLElement) => {
      const cls =
        container.querySelector('[data-slot="role-cards"]')?.className ?? "";
      const cols = [...cls.matchAll(/grid-cols-(\d+)/g)].map((m) =>
        Number(m[1]),
      );
      return Math.max(...cols);
    };

    const { container, unmount } = roster();
    expect(widest(container)).toBe(4);
    unmount();

    const superAdmin = roster({ scope: "super-admin" });
    expect(widest(superAdmin.container)).toBe(5);
  });

  /**
   * FR-202, design node 2215-8224: each glyph sits in a tile tinted with its own
   * colour. The three the drawing shows are sampled from it — emerald, sky and
   * amber at 10% behind a 100% glyph. Super Admin is `destructive` (asked for as
   * "red, destructive like") and Gate Keeper is violet, neither being drawn.
   *
   * Asserted as WHOLE class strings because that is how they must be written:
   * Tailwind scans source text, so a colour assembled by interpolation compiles
   * to no style at all — and only in a production build.
   */
  it("tints each role's icon tile with the design's colour", () => {
    const { container } = roster({ scope: "super-admin" });
    const tiles = [
      ...container.querySelectorAll(
        '[data-slot="role-cards"] [data-slot="card"]',
      ),
    ].map((card) => card.querySelector("span > span")?.className ?? "");

    expect(tiles[0]).toContain("bg-destructive/10");
    expect(tiles[0]).toContain("text-destructive");
    expect(tiles[1]).toContain("text-emerald-500");
    expect(tiles[2]).toContain("text-sky-500");
    expect(tiles[3]).toContain("text-amber-500");
    expect(tiles[4]).toContain("text-violet-500");
  });

  /**
   * FR-202: `search | booth | tenant | status`. The event filter is the ONE
   * addition on the Super Admin's row, and it LEADS the organisation filters
   * because the row reads narrow-then-refine.
   */
  it("orders the filter row by surface", () => {
    const { container, unmount } = roster();
    expect(filterOrder(container)).toEqual([
      "search",
      "booth",
      "tenant",
      "status",
    ]);
    unmount();

    const superAdmin = roster({ scope: "super-admin" });
    expect(filterOrder(superAdmin.container)).toEqual([
      "search",
      "event",
      "booth",
      "tenant",
      "status",
    ]);
  });

  /**
   * FR-202 replaced the role filter with the two organisation filters. Role is
   * already a column and a card; an admin looking for a person knows where they
   * work, not which of five role names the system files them under.
   */
  it("offers no role filter on either surface", () => {
    const { container, unmount } = roster();
    expect(filterOrder(container)).not.toContain("role");
    expect(screen.queryByText("All roles")).toBeNull();
    unmount();

    const superAdmin = roster({ scope: "super-admin" });
    expect(filterOrder(superAdmin.container)).not.toContain("role");
    expect(screen.queryByText("All roles")).toBeNull();
  });

  /**
   * FR-044: an event Admin's list is one event by definition, so an event
   * filter there would have a single option and no effect.
   */
  it("carries the event filter only on the super-admin surface", () => {
    const { container, unmount } = roster();
    expect(filterOrder(container)).not.toContain("event");
    expect(screen.queryByText("All events")).toBeNull();
    unmount();

    const superAdmin = roster({ scope: "super-admin" });
    expect(filterOrder(superAdmin.container)).toContain("event");
    expect(screen.getByText("All events")).toBeTruthy();
  });

  /**
   * FR-203: booth and tenant are searchable across every event, so choosing an
   * event NARROWS them rather than unlocking them.
   *
   * They were disabled without one until the direction of 2026-09-08, on the
   * grounds that an unscoped list had nothing to scope by. That guard belongs to
   * the PLACEMENT picker, which writes; a filter writes nothing, and the guard
   * cost the ability to answer "where does this person work" without already
   * knowing.
   */
  it("leaves a super admin's booth and tenant filters usable with no event chosen", () => {
    roster({ scope: "super-admin", event: undefined });

    for (const label of ["All booths", "All tenants"]) {
      const trigger = screen.getByText(label).closest("button");
      expect(trigger).toBeTruthy();
      expect(trigger?.hasAttribute("disabled")).toBe(false);
      expect(trigger?.getAttribute("aria-disabled")).toBeNull();
    }
  });

  /**
   * The options are searched, not prefetched (FR-198), so a filter restored from
   * the address names something the picker has not loaded. Falling back to the
   * placeholder would say "All tenants" over a table narrowed to one — an empty
   * result explained as an unfiltered list.
   */
  it("names the filtered organisation rather than reading as unfiltered", () => {
    const { container } = roster({ tenant: "t1" });

    expect(screen.queryByText("All tenants")).toBeNull();
    /*
      Scoped to the FILTER, because the row's Assignment cell now names the same
      tenant too (FR-205) — an unscoped match found both and the assertion could
      no longer say which one it read.
    */
    const filter = container.querySelector('[data-filter="tenant"]');
    expect(filter?.textContent).toContain("Kopi Kita");
  });

  /**
   * A SELECT, reverted from tabs on 2026-09-08 (FR-202): design node 2210-4079
   * draws tabs and no longer governs this control.
   *
   * The assertion is on the CONTROL, not on its open list, because the trigger is
   * the whole difference — a select shows one state and hides the rest, which is
   * what FR-192's "deleted appears under none of these" lost when the tabs went.
   */
  it("renders the status filter as a select, not tabs", () => {
    roster();

    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.getByRole("combobox", { name: "Status" })).toBeTruthy();
    expect(screen.getByText("All users")).toBeTruthy();
  });

  /**
   * FR-191: the EVENT column is the ONE structural difference between the two
   * renderings of this surface. An Admin's list is single-event by definition,
   * so carrying it there would be a column with one value repeated down it.
   */
  it("carries the event column only on the super-admin surface", () => {
    const { unmount } = roster();
    expect(screen.queryByText("Event")).toBeNull();
    unmount();

    roster({ scope: "super-admin" });
    expect(screen.getByText("Event")).toBeTruthy();
    expect(screen.getByText("JIVE Jakarta")).toBeTruthy();
  });

  /**
   * FR-191: three cards for an Admin, four for a Super Admin. An event Admin can
   * neither see nor act on a Super Admin account, so counting them on that
   * surface would be a figure with nothing behind it.
   */
  it("shows a Super Admin card only on the super-admin surface", () => {
    const { container, unmount } = roster();
    expect(cardOrder(container)).toEqual([
      "Admin",
      "Tenant",
      "Game Master",
      "Gate Keeper",
    ]);
    expect(screen.getByText("60")).toBeTruthy();
    unmount();

    const superAdmin = roster({ scope: "super-admin" });
    expect(cardOrder(superAdmin.container)).toContain("Super Admin");
    expect(screen.getByText("3")).toBeTruthy();
  });

  /**
   * FR-205, design node 2210-4643: the ROLE is a pill in its own colour, and the
   * ASSIGNMENT carries the same role's glyph beside the name.
   *
   * Asserted on the CLASS because the colour is the subject — and it must be a
   * whole Tailwind class, since one assembled by interpolation compiles to no
   * style at all and only in a production build.
   */
  it("colours the role pill and the assignment icon by role", () => {
    const { container } = roster();

    const role = container.querySelector('[data-slot="role-badge"]');
    expect(role?.className).toContain("text-sky-500");
    expect(role?.className).toContain("bg-sky-500/10");
    expect(role?.textContent).toBe("Tenant");
    expect(role?.querySelector("svg")).toBeTruthy();

    /*
      The assignment cell names the tenant and carries the same role's glyph IN
      THE SAME COLOUR (FR-205).

      The colour is asserted, not just the glyph's presence: `RoleIcon` without
      `tile` inherits its colour from whatever contains it, so in a table cell it
      shipped in the row's grey while every earlier assertion — "there is an
      svg" — still passed.
    */
    const assignment = container.querySelector('[data-slot="assignment"]');
    expect(assignment?.textContent).toBe("Kopi Kita");
    const glyph = assignment?.querySelector("svg");
    expect(glyph).toBeTruthy();
    expect(glyph?.getAttribute("class")).toContain("text-sky-500");
  });

  /**
   * A PLAIN HYPHEN, not an em dash (design node 2210-4643, 2026-09-08). The
   * label is what carries the meaning; the glyph is what the drawing shows.
   */
  it("marks a missing value with a plain hyphen", () => {
    roster({
      staff: staffPage([
        member({
          role_name: "Admin",
          role_id: ROLE_ADMIN,
          assignment: "",
          tenant_id: null,
        }),
      ]),
    });

    const absent = screen.getAllByLabelText("not recorded");
    expect(absent.length).toBeGreaterThan(0);
    expect(absent[0]?.textContent).toBe("-");
    expect(absent[0]?.textContent).not.toBe("\u2014");
  });

  /**
   * FR-005: an Admin is bound to an event, not to a tenant or booth. That is a
   * fact about the role, so the cell renders as ABSENT rather than as a blank
   * one, which would read as a rendering fault.
   */
  it("renders an admin's assignment as absent rather than blank", () => {
    roster({
      staff: staffPage([
        member({ role_name: "Admin", assignment: "", tenant_id: null }),
      ]),
    });

    expect(screen.getAllByLabelText("not recorded").length).toBeGreaterThan(0);
  });

  /**
   * FR-191: Last active reads `users.last_login_at`, and null means the account
   * has never signed in — which every freshly created one has not.
   */
  it("renders a never-signed-in account's last active as absent", () => {
    roster({ staff: staffPage([member({ last_login_at: null })]) });

    expect(screen.getAllByLabelText("not recorded").length).toBeGreaterThan(0);
  });

  /**
   * FR-191 declares the search set as full name and email, and FR-174 requires
   * the list to say which columns it searches. The placeholder is where it says
   * so — a box that silently declines to match a typed username is worse than
   * one that never offered.
   */
  it("names the searched columns in the placeholder", () => {
    roster();

    expect(
      screen.getByPlaceholderText("Search users by name or email"),
    ).toBeTruthy();
  });

  /** An empty roster states what to do, rather than rendering nothing. */
  it("renders an explicit empty state", () => {
    const { container } = roster({ staff: staffPage([], []) });

    expect(screen.getByText(/No users yet/)).toBeTruthy();
    // The cards stay, all reading 0 (FR-202). An event with no staff yet is the
    // clearest case of the rule: hiding them would leave the screen looking
    // broken rather than empty.
    expect(cardOrder(container)).toHaveLength(4);
    expect(screen.getAllByText("0")).toHaveLength(4);
  });
});
