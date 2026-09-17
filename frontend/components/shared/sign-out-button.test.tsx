import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, mock } from "bun:test";

import { SignOutButton } from "./sign-out-button";

afterEach(cleanup);

function show(onConfirm = mock(), label = "Sign out") {
  render(
    <SignOutButton
      onConfirm={onConfirm}
      label={label}
      title="Sign out?"
      description="You will be returned to the sign-in screen."
      confirmLabel="Yes, sign out"
    />,
  );
  return onConfirm;
}

/**
 * THE way out, on every surface that has one (clarified 2026-09-16).
 *
 * These assertions are the reason it exists: the icon used to submit on the
 * first press, at thumb height beside a theme toggle, and a cashier
 * mid-transaction who caught it was back at a sign-in screen.
 */
describe("SignOutButton", () => {
  it("asks before it does anything", async () => {
    const onConfirm = show();

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("does it once the reader confirms", async () => {
    const onConfirm = show();

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const asking = await screen.findByRole("dialog");
    await userEvent.click(
      within(asking).getByRole("button", { name: /yes, sign out/i }),
    );

    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("abandons it on cancel", async () => {
    const onConfirm = show();

    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    const asking = await screen.findByRole("dialog");
    await userEvent.click(
      within(asking).getByRole("button", { name: "Cancel" }),
    );

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("is never a submit itself", async () => {
    /*
      The staff shells wrap this in a `<form action={logout}>` so the sign-out
      is the POST the framework's origin check covers. If the icon were a
      submit, the form would go on the first press and the dialog would be
      decoration over an action that had already happened.
    */
    show();

    expect(
      screen.getByRole("button", { name: "Sign out" }).getAttribute("type"),
    ).toBe("button");
  });

  it("takes its words from the caller", async () => {
    /*
      Staff genuinely sign in, so theirs says so. The visitor board's identity
      is an ASSERTION — no password, no proof of possession — and Principle XII
      forbids calling it a login, a session or an account in any UI string, so
      its words are about the DEVICE forgetting. One icon; two vocabularies.
    */
    render(
      <SignOutButton
        onConfirm={mock()}
        label="Forget this device"
        title="Forget this device?"
        description="The board will stop showing your points on this phone."
        confirmLabel="Yes, forget it"
      />,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Forget this device" }),
    );

    const asking = await screen.findByRole("dialog");
    expect(asking.textContent).toContain("Forget this device?");
    expect(asking.textContent).not.toMatch(/sign|log|session|account/i);
  });
});
