import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

import type { Profile } from "@/types/auth/profile";

mock.module("@/services/auth/change-password", () => ({
  changePassword: mock().mockResolvedValue({ status: "success" }),
}));

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: mock(), push: mock(), replace: mock() }),
  usePathname: () => "/admin/profile",
  useSearchParams: () => new URLSearchParams(),
}));

const { ProfileView } = await import("./profile-view");

afterEach(cleanup);

const profile: Profile = {
  username: "ADMIN-JIVE",
  display_name: "Sri Wahyuni",
  email: "sri@vapefest.my",
  role_id: 3,
  role: "Admin",
  scope_kind: "EVENT",
  event_name: "JIVE Jakarta 2026",
  password_changed_at: "2025-08-16T04:12:00Z",
};

describe("ProfileView", () => {
  /**
   * A grid row's default is `align-items: stretch`, so both cards would take the
   * height of the taller one — and the right card GROWS when the
   * change-password collapsible opens (FR-225). Without `items-start`, expanding
   * that section stretched Profile Information into several hundred pixels of
   * empty card, which reads as a panel that failed to load its own content.
   *
   * A class assertion, deliberately: the defect is invisible to a unit test that
   * only looks at content, and it is not reachable through jsdom layout either.
   * Pinning the one class that prevents it is the cheapest honest guard.
   */
  it("does not stretch the cards to a shared height", () => {
    const { container } = render(<ProfileView profile={profile} />);

    const grid = container.querySelector(".grid");
    expect(grid?.className).toContain("items-start");
  });

  it("carries both cards", () => {
    render(<ProfileView profile={profile} />);

    expect(screen.getByText("Profile Information")).toBeInTheDocument();
    expect(screen.getByText("Password & Security")).toBeInTheDocument();
  });

  /**
   * THE VIEW CARRIES NO PAGE HEADING OF ITS OWN, which changed on 2026-09-11.
   * It rendered `<PageHeading title="Profile" />` until then; the cards now
   * begin the page, each carrying its own title.
   *
   * What survives from that test is the half still worth asserting: the Figma
   * frame's breadcrumb reads "Visitor history" — a copy-paste artefact, since
   * the frame reuses the console shell — and a page that shipped it would name
   * itself after an unrelated screen.
   */
  it("does not inherit the drawing's stale breadcrumb", () => {
    render(<ProfileView profile={profile} />);

    expect(screen.queryByText(/visitor history/i)).toBeNull();
  });

  /**
   * ONE component, two mounts (FR-224). The Super Admin's page renders the same
   * tree from the same endpoint; what differs is the DATA — no event to name,
   * so no scope line — rather than the code.
   */
  it("renders the same page for an account that acts on no event", () => {
    render(
      <ProfileView
        profile={{
          ...profile,
          role_id: 5,
          role: "Super Admin",
          scope_kind: "GLOBAL",
          event_name: null,
        }}
      />,
    );

    expect(screen.getByText("Profile Information")).toBeInTheDocument();
    expect(screen.getByText("Password & Security")).toBeInTheDocument();
    expect(screen.queryByText("JIVE Jakarta 2026")).toBeNull();
  });
});
