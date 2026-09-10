import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RegistrationLink } from "@/components/admin/registration-link";

const written: string[] = [];

function withClipboard(writeText: unknown) {
  vi.stubGlobal("navigator", {
    ...navigator,
    clipboard: writeText === undefined ? undefined : { writeText },
  });
}

beforeEach(() => {
  written.length = 0;
  withClipboard((value: string) => {
    written.push(value);
    return Promise.resolve();
  });
});

function renderLink(over: Record<string, unknown> = {}) {
  return render(
    <RegistrationLink
      slug="gala-dinner"
      ticketTypeId="11111111-2222-3333-4444-555555555555"
      {...over}
    />,
  );
}

const PATH = "/events/gala-dinner/register/11111111-2222-3333-4444-555555555555";

async function clickCopy() {
  await userEvent.click(screen.getByRole("button", { name: /copy registration link/i }));
}

describe("RegistrationLink", () => {
  /**
   * The address is the one the guest form is actually served at: plural
   * `events`, then `register`, then the TICKET TYPE id. A wrong segment lands on
   * the single refusal panel every unavailable registration collapses to, which
   * is deliberately indistinguishable from a closed window or an exhausted
   * quota — so an admin handed a broken link would get no signal it was broken.
   */
  it("shows the registration address the guest form is served at", () => {
    renderLink();

    expect(screen.getByText(`${window.location.origin}${PATH}`)).toBeInTheDocument();
  });

  /**
   * ABSOLUTE, not the path. What this produces is pasted into a message and
   * opened by someone outside the console; a relative path is not something an
   * invitee can act on.
   */
  it("copies an absolute URL", async () => {
    renderLink();

    await clickCopy();

    expect(written).toEqual([`${window.location.origin}${PATH}`]);
    expect(screen.getByRole("button", { name: /copy registration link/i })).toHaveTextContent(
      /copied/i,
    );
  });

  /**
   * The clipboard is refusable by permission, and a refusal must SAY so — the
   * value can be taken by hand, but only if the admin knows the button did
   * nothing.
   */
  it("says so when the clipboard refuses", async () => {
    withClipboard(() => Promise.reject(new Error("denied")));
    renderLink();

    await clickCopy();

    expect(screen.getByRole("status")).toHaveTextContent(/could not copy automatically/i);
  });

  /**
   * The trap an optional chain alone does not cover: `navigator.clipboard` is
   * ABSENT in an insecure context, so `?.writeText(v)` yields `undefined` and
   * `.then()` on it throws a TypeError — in exactly the browsers the chain was
   * meant to protect. It must read as a refusal, not crash the row.
   */
  it("treats an absent clipboard as a refusal rather than throwing", async () => {
    withClipboard(undefined);
    renderLink();

    await clickCopy();

    expect(screen.getByRole("status")).toHaveTextContent(/could not copy automatically/i);
  });

  /** A slug or id carrying a URL-significant character must not bend the address. */
  it("encodes both segments", async () => {
    renderLink({ slug: "a b/c", ticketTypeId: "x?y" });

    await clickCopy();

    expect(written).toEqual([`${window.location.origin}/events/a%20b%2Fc/register/x%3Fy`]);
  });
});
