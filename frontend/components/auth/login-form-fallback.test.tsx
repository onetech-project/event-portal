import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { LoginFormFallback } from "./login-form-fallback";

afterEach(cleanup);

describe("LoginFormFallback", () => {
  /**
   * The shape matters more than it looks. This stands in for the sign-in form
   * while `useSearchParams` suspends, and a fallback that does not match what
   * replaces it makes `/login` jump on every load — the thing FR-024b exists to
   * prevent, and the reason this is not a spinner.
   */
  it("stands in for the whole card, not just the fields", () => {
    const { container } = render(<LoginFormFallback />);

    // Title, subtitle, two labels, two inputs, the button and the footer note:
    // the same eight blocks the form paints, at the same heights. Counting them
    // is what catches a fallback that drifts from the form it stands in for —
    // the drift being what makes the page jump on load.
    expect(container.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(
      8,
    );
  });

  it("announces itself to a screen reader rather than being silent", () => {
    render(<LoginFormFallback />);

    // The bars are decorative and hidden; without this line the page would
    // announce nothing at all while it waits.
    expect(screen.getByText(/loading the sign-in form/i)).toBeInTheDocument();
  });
});
