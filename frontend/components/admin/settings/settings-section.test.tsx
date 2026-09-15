import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import { SettingsSection } from "./settings-section";

afterEach(cleanup);

describe("SettingsSection", () => {
  it("names the card and says what it is for", () => {
    render(
      <SettingsSection
        icon={<span data-testid="icon" />}
        title="Activity Base Points"
        description="Define points for standard event interactions."
      >
        <p>contents</p>
      </SettingsSection>,
    );

    // A heading, not styled text: the three cards are the page's structure, and
    // a screen-reader user navigates Point Management by them.
    expect(
      screen.getByRole("heading", { level: 2, name: "Activity Base Points" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Define points for standard event interactions."),
    ).toBeInTheDocument();
    expect(screen.getByText("contents")).toBeInTheDocument();
    expect(screen.getByTestId("icon")).toBeInTheDocument();
  });

  it("carries a header control when one is given, and nothing when not", () => {
    const { rerender } = render(
      <SettingsSection
        icon={<span />}
        title="Tenant Spending Tiers"
        description="Automate bonus points based on transaction value."
        action={<button type="button">Conditions</button>}
      >
        <p>contents</p>
      </SettingsSection>,
    );

    expect(
      screen.getByRole("button", { name: "Conditions" }),
    ).toBeInTheDocument();

    rerender(
      <SettingsSection
        icon={<span />}
        title="Tenant Spending Tiers"
        description="Automate bonus points based on transaction value."
      >
        <p>contents</p>
      </SettingsSection>,
    );

    expect(screen.queryByRole("button")).toBeNull();
  });
});
