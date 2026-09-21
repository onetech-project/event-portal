import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const setTheme = vi.hoisted(() => vi.fn());
let resolvedTheme = "dark";

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme, setTheme }),
}));

const { ThemeToggle } = await import("./theme-toggle");

beforeEach(() => {
  setTheme.mockReset();
  resolvedTheme = "dark";
});
afterEach(cleanup);

describe("ThemeToggle", () => {
  it("offers light when the surface is dark", async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);

    const button = screen.getByRole("button", { name: /switch to light/i });
    await user.click(button);

    expect(setTheme).toHaveBeenCalledWith("light");
  });

  it("offers dark when the surface is light", async () => {
    resolvedTheme = "light";
    const user = userEvent.setup();
    render(<ThemeToggle />);

    await user.click(screen.getByRole("button", { name: /switch to dark/i }));

    expect(setTheme).toHaveBeenCalledWith("dark");
  });

  /**
   * The control keeps its PLACE before it knows the theme.
   *
   * The choice lives in `localStorage`, which the server cannot read, so the
   * first render cannot know which icon is right. Rendering nothing would make
   * the header jump as it hydrates; this renders the button and disables it.
   */
  it("holds its place in the header rather than appearing late", () => {
    render(<ThemeToggle />);

    expect(
      screen.getByRole("button", { name: /switch to/i }),
    ).toBeInTheDocument();
  });
});
