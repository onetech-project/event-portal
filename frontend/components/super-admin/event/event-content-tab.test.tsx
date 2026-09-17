import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("@/components/super-admin/event/terms-editor-card", () => ({
  TermsEditorCard: () => <div>terms card</div>,
}));
mock.module("@/components/super-admin/event/activities-card", () => ({
  ActivitiesCard: () => <div>activities card</div>,
}));
mock.module("@/components/super-admin/event/guest-stars-card", () => ({
  GuestStarsCard: () => <div>guest stars card</div>,
}));
mock.module("@/components/super-admin/event/guidelines-card", () => ({
  GuidelinesCard: () => <div>guidelines card</div>,
}));
mock.module("@/components/super-admin/event/social-links-card", () => ({
  SocialLinksCard: () => <div>social card</div>,
}));

const { EventContentTab } = await import("./event-content-tab");

afterEach(cleanup);

const content = {
  terms: null,
  activities: [],
  guestStars: [],
  guidelines: [],
  socialLinks: [],
  socialPlatforms: [],
};

/**
 * FR-251: the Terms tab holds the TERMS. It used to hold four cards; the other
 * three moved to Event details, because they describe what the event IS while
 * the terms are a document a guest ACCEPTS.
 */
describe("EventContentTab", () => {
  it("carries the terms editor", () => {
    render(
      <EventContentTab
        eventId="e-1"
        workspace="super-admin"
        content={content}
      />,
    );

    expect(screen.getByText("terms card")).toBeInTheDocument();
  });

  /**
   * The three that moved must not ALSO be here. A passing "Event details has
   * them" test says nothing about whether they were left behind as well — and
   * two editors over one list is how an operator loses an edit.
   */
  it("no longer carries the three sections that moved to Event details", () => {
    render(
      <EventContentTab
        eventId="e-1"
        workspace="super-admin"
        content={content}
      />,
    );

    expect(screen.queryAllByText("activities card").length).toBe(0);
    expect(screen.queryAllByText("guest stars card").length).toBe(0);
    expect(screen.queryAllByText("guidelines card").length).toBe(0);
  });

  /** Social media is its own tab — links off this site, against a list the
   *  organiser does not own. */
  it("does not carry social media", () => {
    render(
      <EventContentTab
        eventId="e-1"
        workspace="super-admin"
        content={content}
      />,
    );

    expect(screen.queryAllByText("social card").length).toBe(0);
  });
});
