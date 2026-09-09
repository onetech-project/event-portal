import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import { UsernameField } from "./username-field";

const fetched = mock();
const original = globalThis.fetch;
let answer: { username: string; available: boolean } | "error" = {
  username: "",
  available: true,
};

beforeEach(() => {
  fetched.mockClear();
  globalThis.fetch = ((path: string) => {
    fetched(path);
    if (answer === "error") {
      return Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve(answer) });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = original;
  cleanup();
});

function renderField(over: Record<string, unknown> = {}) {
  const onChange = mock();
  const view = render(
    <UsernameField value="" onChange={onChange} superAdmin={false} {...over} />,
  );
  return { ...view, onChange };
}

describe("UsernameField", () => {
  /**
   * A space in a username is invisible on the roster, survives a copy-paste, and
   * produces a sign-in that fails for a reason nobody can see. Masked as typed
   * so the field cannot go wrong, rather than refused at submit.
   */
  it("strips the space bar as it is typed", async () => {
    const { onChange } = renderField();

    await userEvent.type(screen.getByRole("textbox"), "a b");

    expect(onChange).toHaveBeenLastCalledWith("b");
    expect(onChange.mock.calls.flat()).not.toContain(" ");
  });

  /** Every kind of whitespace: a pasted tab is the same defect, less visible. */
  it("strips pasted whitespace of every kind", async () => {
    const { onChange } = renderField();

    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.paste("ahmad\tbin ali");

    expect(onChange).toHaveBeenLastCalledWith("ahmadbinali");
  });

  /** Nothing is asked until the admin leaves the field. */
  it("checks nothing until blur", async () => {
    renderField({ value: "budi_01" });

    await userEvent.click(screen.getByRole("textbox"));
    expect(fetched).not.toHaveBeenCalled();

    await userEvent.tab();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
    expect(String(fetched.mock.calls[0]?.[0])).toContain("username=budi_01");
  });

  it("says so when the username is taken", async () => {
    answer = { username: "budi_01", available: false };
    renderField({ value: "budi_01" });

    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.tab();

    expect(await screen.findByText(/already taken/)).toBeTruthy();
    expect(screen.getByRole("textbox").getAttribute("aria-invalid")).toBe(
      "true",
    );
  });

  it("marks a free username without complaining", async () => {
    answer = { username: "budi_01", available: true };
    renderField({ value: "budi_01" });

    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.tab();

    expect(await screen.findByLabelText("That username is free")).toBeTruthy();
    expect(screen.queryByText(/already taken/)).toBeNull();
  });

  /**
   * The one wrong answer here is claiming a name is free when the server never
   * said so. A check that could not answer says that, and the 409 at submit is
   * still there.
   */
  it("admits when it could not check, rather than guessing", async () => {
    answer = "error";
    renderField({ value: "budi_01" });

    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.tab();

    expect(await screen.findByText(/Could not check/)).toBeTruthy();
    expect(screen.queryByText(/already taken/)).toBeNull();
  });

  /**
   * A reply about a name the admin has since edited is dropped: it answers a
   * question they are no longer asking.
   */
  it("ignores an answer for a username that has since changed", async () => {
    answer = { username: "something_else", available: false };
    renderField({ value: "budi_01" });

    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.tab();

    await waitFor(() => expect(fetched).toHaveBeenCalled());
    expect(screen.queryByText(/already taken/)).toBeNull();
  });

  /** A Super Admin's check names the wider surface, as their other reads do. */
  it("asks the cross-event surface for a super admin", async () => {
    answer = { username: "budi_01", available: true };
    renderField({ value: "budi_01", superAdmin: true });

    await userEvent.click(screen.getByRole("textbox"));
    await userEvent.tab();

    await waitFor(() => expect(fetched).toHaveBeenCalled());
    expect(String(fetched.mock.calls[0]?.[0])).toContain("scope=super-admin");
  });

  /** A server-side field error still wins: it is about the submit that failed. */
  it("shows the caller's error ahead of its own", async () => {
    renderField({ value: "budi_01", error: "That username is required." });

    expect(screen.getByText("That username is required.")).toBeTruthy();
  });
});
