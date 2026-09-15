import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

const toast = { success: mock(), error: mock() };
/*
  Sonner portals to <body> and is mounted by the workspace shell, not by this
  field — the real toast would render nowhere in a component test, so the CALL
  is the assertion.
*/
mock.module("sonner", () => ({ toast }));

const { GeneratedPasswordField } = await import("./generated-password-field");

const written: string[] = [];
const originalClipboard = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);

function withClipboard(writeText: () => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
}

beforeEach(() => {
  toast.success.mockClear();
  toast.error.mockClear();
  written.length = 0;
  withClipboard(() => Promise.resolve());
});

afterEach(() => {
  if (originalClipboard) {
    Object.defineProperty(navigator, "clipboard", originalClipboard);
  }
  cleanup();
});

function renderField(over: Record<string, unknown> = {}) {
  return render(
    <GeneratedPasswordField
      password="Ab3Cd4Ef5Gh6"
      onReroll={() => {}}
      onTaken={() => {}}
      {...over}
    />,
  );
}

const copyButton = () => screen.getByRole("button", { name: "Copy password" });

describe("GeneratedPasswordField", () => {
  /**
   * The creator never TYPES the credential — that is the half of FR-045 which
   * survived showing it before the account exists.
   */
  it("shows the password without offering a way to type one", () => {
    renderField();

    expect(screen.getByText("Ab3Cd4Ef5Gh6")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("copies the password and says so", async () => {
    const onTaken = mock();
    withClipboard(() => {
      written.push("Ab3Cd4Ef5Gh6");
      return Promise.resolve();
    });
    renderField({ onTaken });

    await userEvent.click(copyButton());

    expect(written).toEqual(["Ab3Cd4Ef5Gh6"]);
    expect(onTaken).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalled();
  });

  /**
   * A refused clipboard still counts as taken: it is absent in an insecure
   * context and refusable by permission, and blocking on it would make the only
   * screen that creates a staff account unusable. The refusal is said out loud.
   */
  it("still counts as taken when the clipboard refuses, and says why", async () => {
    const onTaken = mock();
    withClipboard(() => Promise.reject(new Error("denied")));
    renderField({ onTaken });

    await userEvent.click(copyButton());

    expect(onTaken).toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  /**
   * The FR-210 warning, which REPLACED the neutral caption on 2026-09-09.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * IT IS UNCONDITIONAL, WHICH IS WHY THE FIELD STOPPED TAKING `taken`.
   *
   * The caption this replaces appended " Copy it to continue." while the step
   * was locked and dropped it once the password had been taken. The warning
   * does neither: the password is unrecoverable whether or not it has been
   * copied, and it is now the only place in the wizard that says so — the
   * screen that used to carry that sentence is gone.
   *
   * The gate itself is NOT asserted here. It never belonged to this component;
   * the wizard reads its own `taken` state, and `create-user-wizard.test.tsx`
   * is where the refusal to advance is covered.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("warns that the password will not be shown again", () => {
    renderField();

    const warning = screen.getByText(
      /Ensure you copy this password\. It will not be shown again\./,
    );
    // Destructive, not muted: the drawing colours it as a warning (node
    // 1439-3886), and a grey line saying something is irreversible reads as
    // help text.
    expect(warning.className).toContain("text-destructive");
  });

  it("keeps warning after the password has been copied", async () => {
    renderField();
    await userEvent.click(copyButton());

    expect(screen.getByText(/It will not be shown again/)).toBeTruthy();
  });

  it("asks the caller to reroll", async () => {
    const onReroll = mock();
    renderField({ onReroll });

    await userEvent.click(
      screen.getByRole("button", { name: "Generate a different password" }),
    );
    expect(onReroll).toHaveBeenCalled();
  });
});
