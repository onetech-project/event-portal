import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as actualStaffService from "@/services/admin/staff";

/*
  ─────────────────────────────────────────────────────────────────────────────
  A REFUSED CREATE, AND WHERE ITS SENTENCES LAND (FR-016b, 2026-09-17).

  Its own file because `create-user-wizard.test.tsx` sits at the 500-line
  ceiling. The mocks repeat that file's, for that file's reasons: the service
  module is SPREAD because `mock.module` is process-wide, the toast is mocked
  because Sonner renders nowhere in a component test, and the network and the
  clipboard are stubbed because a unit test must touch neither.
  ─────────────────────────────────────────────────────────────────────────────
*/
const createUser = vi.hoisted(() =>
  vi.fn(async (): Promise<actualStaffService.NewUserResult> => ({
    status: "success",
  })),
);
vi.mock("@/services/admin/staff", async () => {
  const actual = await vi.importActual<typeof actualStaffService>(
    "@/services/admin/staff",
  );
  return {
    ...actual,
    createUser,
  };
});
const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

const { CreateUserWizard } = await import("./create-user-wizard");

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  cleanup();
});
beforeEach(() => {
  createUser.mockReset();
  toast.success.mockClear();
  toast.error.mockClear();
  toast.dismiss.mockClear();
  globalThis.fetch = ((path: string) =>
    Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve(
          String(path).includes("username-available")
            ? { username: "budi_01", available: true }
            : [],
        ),
    })) as unknown as typeof fetch;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: () => Promise.resolve() },
  });
});

/** Every step answered, standing on Confirm with Create User one click away. */
async function reachConfirm() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <CreateUserWizard
        open
        scope="admin"
        onCreated={() => {}}
        onCancel={() => {}}
      />
    </QueryClientProvider>,
  );
  const next = () => screen.getByRole("button", { name: "Next" });
  await userEvent.type(screen.getByLabelText(/Full name/), "Budi Santoso");
  await userEvent.type(screen.getByLabelText(/Username/), "budi_01");
  await userEvent.click(next());
  await userEvent.click(screen.getByRole("button", { name: /Gate Keeper/ }));
  await userEvent.click(next());
  await userEvent.click(screen.getByRole("button", { name: "Copy password" }));
  await userEvent.click(next());
  expect(screen.getByText(/Step 4 of 4/)).toBeTruthy();
}

/** The block a wizard field draws around its label, input and error. */
const fieldBlock = (label: RegExp) =>
  screen.getByLabelText(label).closest("label") as HTMLElement;

describe("CreateUserWizard refusals", () => {
  /*
    The availability check is advisory; the API's conflict is the rule. The
    refusal names `username` — a Basic Info input — and arrives with NO message
    beside it, which is the shape that read "That account could not be
    created." on Confirm.
  */
  it("returns to the step holding a refused input, with the sentence under it", async () => {
    createUser.mockImplementation(async () => ({
      status: "error",
      fieldErrors: {
        username:
          "That username is already taken. Usernames are unique across every event.",
      },
    }));
    await reachConfirm();

    await userEvent.click(screen.getByRole("button", { name: "Create User" }));

    expect(await screen.findByText(/Step 1 of 4/)).toBeTruthy();
    expect(fieldBlock(/Username/).textContent).toContain(
      "That username is already taken. Usernames are unique across every event.",
    );
    // The answers survive the trip back; only the refusal was added.
    expect((screen.getByLabelText(/Full name/) as HTMLInputElement).value).toBe(
      "Budi Santoso",
    );
  });

  /*
    THE NAMES AGREE. The action maps the API's `display_name` onto the form's
    `displayName`; the slot read `display_name` and so showed nothing.
  */
  it("puts a refused full name under Full name", async () => {
    createUser.mockImplementation(async () => ({
      status: "error",
      fieldErrors: { displayName: "A name is required." },
    }));
    await reachConfirm();

    await userEvent.click(screen.getByRole("button", { name: "Create User" }));

    expect(await screen.findByText(/Step 1 of 4/)).toBeTruthy();
    expect(fieldBlock(/Full name/).textContent).toContain(
      "A name is required.",
    );
  });

  it("stays on Confirm and toasts a field error no step renders (FR-016b, amended 2026-09-24)", async () => {
    // A tenant is chosen through a picker with no error slot of its own, so a
    // refusal filed under `tenant_id` has no step to return to.
    createUser.mockImplementation(async () => ({
      status: "error",
      fieldErrors: {
        tenant_id: "That tenant belongs to another event.",
      } as Record<string, string>,
    }));
    await reachConfirm();

    await userEvent.click(screen.getByRole("button", { name: "Create User" }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith(
      "That tenant belongs to another event.",
      expect.anything(),
    );
    expect(screen.getByText(/Step 4 of 4/)).toBeTruthy();
  });
});
