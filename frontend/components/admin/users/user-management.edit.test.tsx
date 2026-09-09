import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { RoleCount, StaffPage, StaffRow } from "@/types/points/admin";

/*
  The roster renders `ServerDataTable` (FR-183), whose pager and search read the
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

const member = (over: Partial<StaffRow> = {}): StaffRow => ({
  id: "u1",
  username: "budi_884201",
  email: "budi@example.com",
  phone: "081234567890",
  display_name: "Budi Santoso",
  role_id: 1,
  role_name: "Tenant",
  is_active: true,
  tenant_id: "t1",
  booth_id: null,
  assignment: "Kopi Kita",
  last_login_at: null,
  event_id: "e1",
  event_name: "JIVE Jakarta",
  can_edit: true,
  can_delete: true,
  ...over,
});

const cards: RoleCount[] = [
  { role_id: 1, role_name: "Tenant", active_accounts: 60 },
];

function staffPage(items: StaffRow[]): StaffPage {
  return {
    items,
    page: 1,
    limit: 20,
    total: items.length,
    total_pages: 1,
    role_counts: cards,
  };
}

function roster(staff: StaffPage) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <UserManagement
        scope="admin"
        staff={staff}
        query=""
        status={undefined}
        tenant={undefined}
        booth={undefined}
      />
    </QueryClientProvider>,
  );
}

/**
 * The roster's DIALOGS, split from `user-management.test.tsx` when that file
 * crossed the 500-line rule. The qualifier form is the convention this frontend
 * already uses when one subject needs several files.
 */
describe("UserManagement dialogs", () => {
  /**
   * FR-195: the edit form opens FILLED with the account being edited.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THIS TEST HAS TO LIVE HERE, NOT IN THE DIALOG'S OWN FILE.
   *
   * `EditUserDialog`'s own tests mount it WITH a user, so its `useState`
   * initialisers see the row and every field fills — they passed throughout the
   * period the form was opening blank in the browser. The application mounts it
   * permanently with `user={null}` (that is what closes it) and hands it a row
   * later, at which point `useState` ignores the new initial value.
   *
   * Only rendering the roster and pressing Edit reproduces that, which is why
   * the assertion is here.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("opens the edit form filled with the account being edited", async () => {
    roster(
      staffPage([member({ username: "budi_884201", phone: "081234567890" })]),
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Edit budi_884201" }),
    );

    expect(screen.getByDisplayValue("budi_884201")).toBeTruthy();
    expect(screen.getByDisplayValue("081234567890")).toBeTruthy();
    // The role is seeded too, so the chip opens already chosen (FR-205 put
    // `role_id` on the row, which is what makes that possible).
    expect(
      screen
        .getByRole("button", { name: /Tenant/ })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });
});
