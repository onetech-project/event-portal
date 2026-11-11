import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import * as actualStaffService from "@/services/admin/staff";

import type { RoleCount, StaffPage, StaffRow } from "@/types/points/admin";

/*
  The roster renders `ServerDataTable` (FR-183), whose pager and search read the
  address. jsdom has no app router, so without this every render throws
  "invariant expected app router to be mounted".
*/
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/admin/user-management",
  useSearchParams: () => new URLSearchParams(),
}));

/*
  SPREAD THE REAL MODULE — `mock.module` is process-wide, and a factory returning
  only `updateUser` would delete every other export for every other test file
  (edit-user-dialog.test.tsx records the failure that taught this).
*/
const updateUser = vi.fn(async () => ({ status: "success" as const }));
vi.mock("@/services/admin/staff", async () => {
  const actual = await vi.importActual<typeof actualStaffService>(
    "@/services/admin/staff",
  );
  return {
    ...actual,
    updateUser,
  };
});

const { UserManagement } = await import("./user-management");

afterEach(cleanup);
beforeEach(() => {
  updateUser.mockClear();
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
});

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
  event_name: "MANJO Jakarta",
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
      <Toaster />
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

    // THE ACTIONS ARE A MENU NOW, not two icon buttons. Opening it first is the
    // whole difference: Delete is destructive and reads as such with a word and
    // a colour, which a disabled icon could not say.
    await userEvent.click(
      screen.getByRole("button", { name: "Actions for budi_884201" }),
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));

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

  /**
   * ─────────────────────────────────────────────────────────────────────────
   * NO PASSWORD ON THE PAGE AFTER A SAVE (spec 028 research Decision 36).
   *
   * A banner used to repeat the committed password on the roster. The dialog
   * now refuses to save a password until it has been copied (FR-196), so the
   * banner repeated a credential the admin already held and left it on screen.
   * The account is named in a toast; the credential appears nowhere.
   * ─────────────────────────────────────────────────────────────────────────
   */
  it("names the account in a toast after a password change, and shows the password nowhere", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    });
    roster(staffPage([member({ username: "budi_884201" })]));

    await userEvent.click(
      screen.getByRole("button", { name: "Actions for budi_884201" }),
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    await userEvent.click(
      screen.getByRole("button", { name: /Generate new password/ }),
    );
    // Scoped to the DIALOG: the roster behind it shows a twelve-digit phone
    // number that matches the same pattern.
    const proposed =
      within(screen.getByRole("dialog")).getByText(/^[A-Za-z0-9]{12}$/)
        .textContent ?? "";
    await userEvent.click(
      screen.getByRole("button", { name: "Copy password" }),
    );
    const save = screen.getByRole("button", { name: "Save changes" });
    await waitFor(() => expect(save.hasAttribute("disabled")).toBe(false));
    await userEvent.click(save);

    expect(await screen.findByText("Password changed")).toBeInTheDocument();
    expect(
      screen.getByText("budi_884201 must sign in with the new password."),
    ).toBeInTheDocument();
    expect(proposed).toMatch(/^[A-Za-z0-9]{12}$/);
    expect(screen.queryByText(proposed)).toBeNull();
    expect(screen.queryByText(/New password:/)).toBeNull();
  });

  it("raises no password toast for a save that changed no password", async () => {
    roster(staffPage([member({ username: "budi_884201" })]));

    await userEvent.click(
      screen.getByRole("button", { name: "Actions for budi_884201" }),
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(updateUser).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Password changed")).toBeNull();
  });
});
