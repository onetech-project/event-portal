import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as actualStaffService from "@/services/admin/staff";

/*
  TYPED AS THE SERVICE'S OWN RESULT, not inferred from this success shape. Bun
  pins a mock's type to its initial implementation, so an inferred one refuses
  `mockImplementationOnce` with a FAILURE outcome — and the failure path is a
  branch this file has to cover.
*/
const createUser = vi.hoisted(() =>
  vi.fn(async (): Promise<actualStaffService.NewUserResult> => ({
    status: "success",
    credential: {
      id: "u9",
      username: "budi",
      display_name: "Budi",
      role_name: "Tenant",
      initial_password: "Ab3Cd4Ef5Gh6",
    },
  })),
);
/*
  SPREAD THE REAL MODULE, never replace it.

  `mock.module` is PROCESS-WIDE: a factory returning only the symbols this file
  cares about deletes every other export for every other test file in the run.
  Measured 2026-09-08 — `{ createUser }` alone broke the edit dialog's suite with
  "Export named 'updateUser' not found", a failure that names a module this file
  does not test and points at no line in it.
*/
vi.mock("@/services/admin/staff", async () => {
  const actual = await vi.importActual<typeof actualStaffService>(
    "@/services/admin/staff",
  );
  return {
    ...actual,
    createUser,
  };
});

const { CreateUserWizard } = await import("./create-user-wizard");

const toast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));
/*
  Sonner portals to <body> and is mounted by the workspace shell, not by this
  dialog — so the real toast would render nowhere in a component test. Mocked at
  the module so the CALL is the assertion, which is the part this file owns.
*/
vi.mock("sonner", () => ({ toast }));

const written: string[] = [];

/*
  The username field asks the server whether the name is free when it loses focus
  (FR-204). Unstubbed, happy-dom resolves that relative URL against
  http://localhost:3000 and the suite reaches a REAL dev server — which answered
  401 and left `connect ECONNREFUSED` in the log on machines without one. A test
  that touches the network is not a unit test.
*/
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  cleanup();
});
beforeEach(() => {
  createUser.mockClear();
  toast.success.mockClear();
  toast.error.mockClear();
  toast.dismiss.mockClear();
  written.length = 0;
  // Routed by URL: a blanket stub answered the EVENTS endpoint with the
  // username shape too, so `events.data` stopped being an array and the event
  // step's Select broke — a failure two screens away from the stub that caused
  // it.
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
  // happy-dom has no clipboard. Without a stub every test would take the
  // component's FAILURE path, which also unlocks Next — so the flow tests would
  // pass while proving nothing about the copy they claim to make.
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) => {
        written.push(text);
        return Promise.resolve();
      },
    },
  });
});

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

function renderWizard(over: Record<string, unknown> = {}) {
  return withQuery(
    <CreateUserWizard
      open
      scope="admin"
      onCreated={() => {}}
      onCancel={() => {}}
      {...over}
    />,
  );
}

const next = () => screen.getByRole("button", { name: "Next" });

async function fillBasics() {
  await userEvent.type(screen.getByLabelText(/Full name/), "Budi Santoso");
  await userEvent.type(screen.getByLabelText(/Username/), "budi_01");
}

/** Basic Info → Role & Access, with an event-scoped role that needs no picker. */
async function reachAccountSettings() {
  await fillBasics();
  await userEvent.click(next());
  await userEvent.click(screen.getByRole("button", { name: /Gate Keeper/ }));
  await userEvent.click(next());
}

/** The password on screen. */
const shownPassword = () =>
  screen.getByText(/^[A-Za-z2-9]{12}$/).textContent ?? "";

/** Copy it, which is what unlocks Next (2026-09-08). */
async function copyPassword() {
  await userEvent.click(screen.getByRole("button", { name: "Copy password" }));
}

describe("CreateUserWizard", () => {
  /**
   * The design NAMES its steps (node 1439-3304), and the header and the bar are
   * driven by one list so they cannot disagree about which screen is on.
   */
  it("names the step in the header and the bar", () => {
    renderWizard();

    expect(screen.getByText("Add New User")).toBeTruthy();
    expect(screen.getByText("Step 1 of 4 — Basic Info")).toBeTruthy();
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(["Basic Info", "Role & Access", "Account Settings", "Confirm"]);
  });

  /**
   * FR-194: the username is TYPED, not generated, so Basic Info has to carry a
   * field for it — which the design does not draw.
   */
  it("asks for a username the design does not draw", () => {
    renderWizard();
    expect(screen.getByLabelText(/Username/)).toBeTruthy();
  });

  /** A wizard that walks past an unanswered question fails three screens later. */
  it("cannot advance past Basic Info until the required fields are answered", async () => {
    renderWizard();

    expect(next().hasAttribute("disabled")).toBe(true);
    await fillBasics();
    expect(next().hasAttribute("disabled")).toBe(false);
  });

  /**
   * FR-190 and FR-202: the role is a row of CHIPS, not a select, and it never
   * offers Super Admin. Admin is the Super Admin's alone (FR-042).
   */
  it("offers the roles as chips, never Super Admin, and Admin only to a super admin", async () => {
    renderWizard();
    await fillBasics();
    await userEvent.click(next());

    expect(screen.queryByText("Choose a role")).toBeNull();
    expect(screen.getByRole("button", { name: /Game Master/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Super Admin/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Admin/ })).toBeNull();
  });

  /**
   * FR-207: the EVENT is no longer a step of its own. It is a dropdown on top of
   * Role & Access, so both surfaces are FOUR steps — same question, one screen
   * earlier, beside what it governs.
   */
  it("counts four steps for a super admin and asks for the event inside Role & Access", async () => {
    renderWizard({ scope: "super-admin" });
    expect(screen.getByText("Step 1 of 4 — Basic Info")).toBeTruthy();

    await fillBasics();
    await userEvent.click(next());

    expect(screen.getByText("Step 2 of 4 — Role & Access")).toBeTruthy();
    expect(screen.getByText("Choose an event")).toBeTruthy();
    // Nothing is answered yet, so the step cannot be walked past.
    expect(next().hasAttribute("disabled")).toBe(true);
  });

  /**
   * FR-207: the roles are LOCKED until the event is named — a role is held on
   * one, so choosing it first would be answering a question out of order.
   *
   * Locked rather than hidden: a reader has to see what they will be choosing
   * from, and a control that appears out of nowhere reads as a bug in the form.
   */
  it("locks the role chips until a super admin names an event", async () => {
    renderWizard({ scope: "super-admin" });
    await fillBasics();
    await userEvent.click(next());

    expect(
      screen
        .getByRole("button", { name: /Game Master/ })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(screen.getByText(/Choose an event first/)).toBeTruthy();
  });

  /** An event Admin is never asked: their role names one event (FR-044). */
  it("asks an admin for no event at all", async () => {
    renderWizard();
    await fillBasics();
    await userEvent.click(next());

    expect(screen.getByText("Step 2 of 4 — Role & Access")).toBeTruthy();
    expect(screen.queryByText("Choose an event")).toBeNull();
    expect(
      screen
        .getByRole("button", { name: /Game Master/ })
        .hasAttribute("disabled"),
    ).toBe(false);
  });

  /**
   * FR-005: Gate Keeper is held on the EVENT, so it reveals no organisation
   * picker — and, having nothing left to answer, can advance immediately.
   */
  it("asks an event-scoped role for no assignment", async () => {
    renderWizard();
    await fillBasics();
    await userEvent.click(next());
    await userEvent.click(screen.getByRole("button", { name: /Gate Keeper/ }));

    expect(screen.queryByLabelText("Search Tenants")).toBeNull();
    expect(screen.queryByLabelText("Search Booths")).toBeNull();
    expect(next().hasAttribute("disabled")).toBe(false);
  });

  /**
   * FR-195: a tenant-or-booth role has no destination until one is named, and
   * the picker is a SEARCH BOX over a list (nodes 1432-12785, 1432-14465), not a
   * popover.
   */
  it("reveals a searchable list for a booth role, and cannot advance without a booth", async () => {
    renderWizard();
    await fillBasics();
    await userEvent.click(next());
    await userEvent.click(screen.getByRole("button", { name: /Game Master/ }));

    expect(screen.getByLabelText("Search Booths")).toBeTruthy();
    expect(next().hasAttribute("disabled")).toBe(true);
  });

  /**
   * Node 1439-3886: Account Settings GENERATES the password and shows it, with
   * reroll and copy. Until 2026-09-08 the step collected nothing and the
   * credential appeared only after creation.
   *
   * The creator still never TYPES it — there is no editable field here, which is
   * the half of FR-045 that survived the reversal.
   */
  it("generates the password on the Account Settings step and offers a reroll", async () => {
    renderWizard();
    await reachAccountSettings();

    expect(screen.getByText("Step 3 of 4 — Account Settings")).toBeTruthy();
    // The neutral caption became the FR-210 warning on 2026-09-09: this step is
    // now the only place the reader is told the password is unrecoverable.
    expect(screen.getByText(/Ensure you copy this password/)).toBeTruthy();

    const first = shownPassword();
    expect(first).toHaveLength(12);

    await userEvent.click(
      screen.getByRole("button", { name: "Generate a different password" }),
    );
    expect(shownPassword()).not.toBe(first);

    // Readonly by construction: no input to type a chosen credential into.
    expect(screen.queryByDisplayValue(first)).toBeNull();
  });

  /**
   * The password is shown ONCE and is not recoverable, so advancing without
   * taking it creates an account nobody can sign into — recoverable only by a
   * reset, which is a different password and a second conversation with the
   * person waiting for it.
   */
  it("will not advance until the password has been copied", async () => {
    renderWizard();
    await reachAccountSettings();

    expect(next().hasAttribute("disabled")).toBe(true);
    await copyPassword();
    expect(next().hasAttribute("disabled")).toBe(false);
    expect(written).toEqual([shownPassword()]);
  });

  /**
   * RE-LOCKS on a reroll. Copying one password and then generating another would
   * hand the admin a credential the account does not have — the failure this
   * whole gate exists to prevent, arrived at from the other direction.
   */
  it("locks again when the password is rerolled after copying", async () => {
    renderWizard();
    await reachAccountSettings();
    await copyPassword();
    expect(next().hasAttribute("disabled")).toBe(false);

    await userEvent.click(
      screen.getByRole("button", { name: "Generate a different password" }),
    );
    expect(next().hasAttribute("disabled")).toBe(true);
  });

  /**
   * A REFUSED clipboard still unlocks. It is absent in an insecure context and
   * refusable by permission, and this is the only step of the only screen that
   * creates a staff account — blocking on it would make the console unusable in
   * a browser that says no. The refusal is said out loud instead.
   */
  it("unlocks and says so when the clipboard refuses", async () => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    });

    renderWizard();
    await reachAccountSettings();
    await copyPassword();

    expect(next().hasAttribute("disabled")).toBe(false);
    expect(toast.error).toHaveBeenCalled();
  });

  /**
   * The password the wizard generated is what gets SENT (2026-09-08). The API
   * issues one only when none arrives, so a submit that dropped it would create
   * an account whose credential nobody on this screen ever saw.
   */
  it("submits the password it generated", async () => {
    renderWizard();
    await reachAccountSettings();

    const shown = shownPassword();
    await copyPassword();
    expect(toast.success).toHaveBeenCalled();
    await userEvent.click(next());
    await userEvent.click(screen.getByRole("button", { name: "Create User" }));

    expect(createUser).toHaveBeenCalled();
    const [input] = createUser.mock.calls[0] as unknown as [
      { password?: string },
    ];
    expect(input.password).toBe(shown);
  });

  /**
   * The wizard ENDS at Confirm (FR-210).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * "budi" IS THE ASSERTION, NOT "budi_01".
   *
   * `fillBasics` types **budi_01** and the stubbed create echoes **budi** back.
   * They differ on purpose: the toast must name the account the SERVER says it
   * wrote, not the one the form holds. The two are normally identical, so a
   * component reading its own state would pass every test where they agree and
   * fail only where the create path normalised the name — which is exactly the
   * case that matters, because the reader then hands over a username that will
   * not sign in (research decision 10).
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("closes and announces the account when the create succeeds", async () => {
    const onCreated = vi.fn();
    renderWizard({ onCreated });
    await reachAccountSettings();
    await copyPassword();
    await userEvent.click(next());
    await userEvent.click(screen.getByRole("button", { name: "Create User" }));

    expect(onCreated).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith("User created", {
      description: "budi can sign in now.",
    });
  });

  /**
   * The `reset()` half, and the only tier that can see it cheaply.
   *
   * `finish()` was the sole caller of `reset()` and the retired screen's Done
   * button was its sole invoker; both are gone. A success path that calls
   * `onCreated()` alone leaves every visible symptom correct and surfaces on the
   * NEXT open, holding the last account's answers and a password that already
   * belongs to somebody. The dialog is mounted permanently here, so what the
   * next open would show is on screen the moment the create returns.
   */
  it("returns to an empty Basic Info after a success", async () => {
    renderWizard();
    await reachAccountSettings();

    const shown = shownPassword();
    await copyPassword();
    await userEvent.click(next());
    await userEvent.click(screen.getByRole("button", { name: "Create User" }));

    expect(screen.getByText(/Step 1 of 4/)).toBeTruthy();
    /*
      The secret is not repeated, which used to be a property of the success
      screen and is now a property of there not being one. Kept as an assertion
      because "the password is on screen after the account exists" is the exact
      thing FR-045 has always refused, however the wizard ends.
    */
    expect(screen.queryByText(shown)).toBeNull();
    expect((screen.getByLabelText(/Full name/) as HTMLInputElement).value).toBe(
      "",
    );
    expect((screen.getByLabelText(/Username/) as HTMLInputElement).value).toBe(
      "",
    );
  });

  // A FAILED create keeps the dialog open, on Confirm, with the reason TOASTED
  // (FR-016b, amended 2026-09-24) — so the answers survive, and `onCreated`
  // must not fire, or the roster would refresh over an account never written.
  it("keeps the dialog open, and toasts the reason, when the create fails", async () => {
    createUser.mockImplementationOnce(async () => ({
      status: "error" as const,
      message: "That username is already taken.",
    }));
    const onCreated = vi.fn();
    renderWizard({ onCreated });
    await reachAccountSettings();
    await copyPassword();
    await userEvent.click(next());
    await userEvent.click(screen.getByRole("button", { name: "Create User" }));

    expect(toast.error).toHaveBeenCalledWith(
      "That username is already taken.",
      expect.anything(),
    );
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByText(/Step 4 of 4/)).toBeTruthy();
  });

  /** Node 1439-818: the Confirm step is an ACCESS SUMMARY, reviewed before writing. */
  it("reviews the answers before creating", async () => {
    renderWizard();
    await reachAccountSettings();
    await copyPassword();
    await userEvent.click(next());

    expect(screen.getByText("Access summary")).toBeTruthy();
    expect(screen.getByText("Budi Santoso")).toBeTruthy();
    expect(screen.getByText("budi_01")).toBeTruthy();
    expect(screen.getByText("Gate Keeper")).toBeTruthy();
    expect(
      screen.getByText(/Review the details above before creating/),
    ).toBeTruthy();
  });
});
