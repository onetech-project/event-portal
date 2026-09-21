import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/login/logout", () => ({ logout: vi.fn() }));
// Where signing out returns to comes from the ADDRESS now (spec 030 FR-036).
const pathname = "/tenant";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

const { OperatorHeader } = await import("./operator-header");

afterEach(cleanup);

describe("OperatorHeader", () => {
  /**
   * The organisation, not the person. An operator acts AS their booth or
   * tenant, and that is what a visitor is owed points by.
   */
  it("names the organisation", () => {
    render(
      <OperatorHeader
        icon={<svg data-testid="icon" />}
        organisation="Booth Vape Saber"
        role="Game Master"
      />,
    );

    expect(screen.getByText("Booth Vape Saber")).toBeInTheDocument();
    expect(screen.getByText("Game Master")).toBeInTheDocument();
  });

  /**
   * An Admin and a Gate Keeper are scoped to no organisation, so the API
   * returns null. The bar must still say something — an empty header reads as
   * a broken page.
   */
  it("falls back to the role when there is no organisation", () => {
    render(
      <OperatorHeader
        icon={<svg data-testid="icon" />}
        organisation={null}
        role="Gate Keeper"
      />,
    );

    expect(screen.getAllByText("Gate Keeper").length).toBeGreaterThanOrEqual(1);
  });

  it("offers a way out", () => {
    render(
      <OperatorHeader
        icon={<svg data-testid="icon" />}
        organisation="Kopi Kita"
        role="Tenant"
      />,
    );
    expect(
      screen.getByRole("button", { name: /sign out/i }),
    ).toBeInTheDocument();
  });

  /**
   * The icon is what tells three otherwise identical bars apart at a glance —
   * a store, a gamepad, a shield. It became a required prop with no default, so
   * a workspace that forgets one is a type error rather than a blank square;
   * this covers the rendering half of that.
   */
  it("shows the workspace's own icon", () => {
    render(
      <OperatorHeader
        icon={<svg data-testid="icon" />}
        organisation="Kopi Kita"
        role="Tenant"
      />,
    );

    expect(screen.getByTestId("icon")).toBeInTheDocument();
  });
});
