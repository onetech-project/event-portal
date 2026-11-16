import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import type { Profile } from "@/types/auth/profile";

import { ProfileInformationCard } from "./profile-information-card";

afterEach(cleanup);

const admin: Profile = {
  username: "ADMIN-MANJO",
  display_name: "Sri Wahyuni",
  email: "sri@vapefest.my",
  role_id: 3,
  role: "Admin",
  scope_kind: "EVENT",
  event_name: "MANJO Jakarta 2026",
  password_changed_at: null,
};

describe("ProfileInformationCard", () => {
  /**
   * ───────────────────────────────────────────────────────────────────────────
   * THE ASSERTION THE DESIGN WOULD HAVE TALKED US OUT OF.
   *
   * Node `1603-3433` draws `admin@vapefest.my` where the identity sits, and no
   * username anywhere — because it was drawn before 2026-09-08, when the Super
   * Admin's email WAS their sign-in credential. FR-007 withdrew that and
   * migration 000033 dropped the unique index behind it.
   *
   * Matching the drawing literally ships a profile page that cannot tell a user
   * the name they sign in with. This row is a CORRECTION, not a liberty, and
   * this test is what stops someone "fixing" the page back to the drawing.
   * ───────────────────────────────────────────────────────────────────────────
   */
  it("shows the username, which the design does not draw", () => {
    render(<ProfileInformationCard profile={admin} />);

    expect(screen.getByText("Username")).toBeInTheDocument();
    expect(screen.getByText("ADMIN-MANJO")).toBeInTheDocument();
  });

  it("shows the name, the email and the role", () => {
    render(<ProfileInformationCard profile={admin} />);

    expect(screen.getByText("sri@vapefest.my")).toBeInTheDocument();
    expect(screen.getByText("Committee Position")).toBeInTheDocument();
    expect(screen.getByText("Admin")).toBeInTheDocument();
  });

  /**
   * `users.email` is nullable and CONTACT ONLY (A-19) — nothing authenticates
   * on it, nothing looks an account up by it, and nothing in this system emails
   * staff (A-17). An account without one is ordinary rather than broken.
   *
   * A dash rather than an empty cell, which reads as a page that failed to load.
   *
   * A PLAIN HYPHEN, not an em dash. `lib/format.ts` uses `—` for absent values
   * elsewhere, and this row deliberately does not follow it — the difference is
   * small enough that a later reader may "correct" it, so the assertion is
   * exact rather than a loose match on any dash.
   *
   * The sibling "Last changed" row uses NEITHER, and that is the distinction
   * worth keeping: a NULL there means the password has never been changed since
   * it was issued (FR-226), which is a fact rather than an absence.
   */
  it("renders an absent email as a dash, rather than leaving a blank", () => {
    render(<ProfileInformationCard profile={{ ...admin, email: null }} />);

    expect(screen.getByText("-")).toBeInTheDocument();
    expect(screen.queryByText("Not set")).toBeNull();
    // FR-205's second half: the glyph carries no meaning to a screen reader, so
    // the label does. Without it the Email row simply announces nothing.
    expect(screen.getByLabelText("not recorded")).toBeInTheDocument();
  });

  it("names the event an admin acts on", () => {
    render(<ProfileInformationCard profile={admin} />);

    expect(screen.getByText("MANJO Jakarta 2026")).toBeInTheDocument();
  });

  /**
   * A Super Admin acts on no single event (FR-134), so there is nothing to
   * name. The line is not rendered at all — not rendered blank, and not filled
   * with an invented name.
   */
  it("renders no scope line for an account that acts on no event", () => {
    render(
      <ProfileInformationCard
        profile={{
          ...admin,
          role_id: 5,
          role: "Super Admin",
          scope_kind: "GLOBAL",
          event_name: null,
        }}
      />,
    );

    expect(screen.queryByText("MANJO Jakarta 2026")).toBeNull();
    expect(screen.getByText("Super Admin")).toBeInTheDocument();
  });

  /**
   * FR-224: the page DISPLAYS an account, it does not edit one. Editing stays
   * in user management (FR-189's self exception); a second entrance here would
   * be two screens disagreeing about which is authoritative.
   */
  it("offers no way to edit anything", () => {
    render(<ProfileInformationCard profile={admin} />);

    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  // Four rows, not five. Mirroring the create wizard's five-fact Access Summary
  // (FR-210) was offered and declined.
  it("does not show a phone number", () => {
    render(<ProfileInformationCard profile={admin} />);

    expect(screen.queryByText(/phone/i)).toBeNull();
  });
});
