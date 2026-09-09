import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "bun:test";

import { VisitorCard } from "./visitor-card";

afterEach(cleanup);

const props = {
  name: "Nova Reign",
  code: "TKT-1881-VIS",
  email: "nova@example.com",
  emailIsPlaceholder: false,
};

describe("VisitorCard", () => {
  it("shows who is about to be credited, and their ticket", () => {
    render(<VisitorCard {...props} />);

    expect(screen.getByText("Nova Reign")).toBeInTheDocument();
    expect(screen.getByText("TKT-1881-VIS")).toBeInTheDocument();
    expect(screen.getByText("NR")).toBeInTheDocument();
  });

  /**
   * An operator holds a phone at chest height in a crowd. A stranger's address
   * should not be readable over their shoulder to complete a sale — but it has
   * to be reachable, because a mismatched ticket is the dispute it settles.
   */
  it("keeps the email behind a disclosure", async () => {
    render(<VisitorCard {...props} />);
    expect(screen.queryByText("nova@example.com")).toBeNull();

    await userEvent.click(screen.getByRole("button"));

    expect(screen.getByText("nova@example.com")).toBeInTheDocument();
  });

  it("does not reveal a placeholder address as if it were one", async () => {
    render(<VisitorCard {...props} emailIsPlaceholder />);
    await userEvent.click(screen.getByRole("button"));

    expect(screen.getByText("Not provided")).toBeInTheDocument();
    expect(screen.queryByText("nova@example.com")).toBeNull();
  });

  /**
   * The reason for using shadcn's Accordion rather than a button and a boolean.
   *
   * These are the parts that are easy to leave out of a hand-rolled disclosure
   * and hard to notice missing: the trigger reports its state, and it points at
   * the panel it controls. Without them a screen-reader user is told there is a
   * button and never told what it did.
   */
  it("announces itself as a disclosure, not just a button", async () => {
    render(<VisitorCard {...props} />);
    const trigger = screen.getByRole("button");

    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    // `aria-controls` appears only once the panel does — Base UI unmounts the
    // panel while closed, so there is nothing to point at until it opens.
    expect(trigger.getAttribute("aria-controls")).toBeTruthy();
  });

  it("never renders an empty avatar", () => {
    const { rerender } = render(<VisitorCard {...props} name="Prince" />);
    expect(screen.getByText("P")).toBeInTheDocument();

    // A name that is whitespace is not a state worth crashing on.
    rerender(<VisitorCard {...props} name="   " />);
    expect(screen.getByText("?")).toBeInTheDocument();
  });

  it("leaves an already-capitalised name alone", () => {
    render(<VisitorCard {...props} name="AYU LESTARI" />);
    expect(screen.getByText("AL")).toBeInTheDocument();
  });

  /**
   * The design's cyan halo (node 628-4953), and the reason it is written
   * through the token rather than as a hex: the same mistake elsewhere in this
   * feature froze the crimson FALLBACK into a scan frame's glow, so an event
   * with any other colour got a correctly-coloured border inside the wrong
   * halo. A shadow is a colour like any other and belongs to the palette.
   */
  it("wears the cyan glow from the design, derived from the token", () => {
    const { container } = render(<VisitorCard {...props} />);
    const card = container.querySelector("[data-slot=accordion]");

    expect(card?.className).toContain("shadow-[0_0_15px_color-mix");
    expect(card?.className).toContain("var(--highlight)");
    expect(card?.className).not.toMatch(/#[0-9a-f]{6}|rgba?\(/i);
  });
});
