import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, mock } from "bun:test";

mock.module("@/components/super-admin/event/social-links-card", () => ({
  SocialLinksCard: () => <div>social card</div>,
}));

const { EventSocialTab } = await import("./event-social-tab");

afterEach(cleanup);

/** FR-230: social media is its own tab, beside Terms & content rather than in it. */
describe("EventSocialTab", () => {
  it("renders the event's social links editor", () => {
    render(
      <EventSocialTab
        eventId="e-1"
        workspace="super-admin"
        content={{
          terms: null,
          activities: [],
          guestStars: [],
          guidelines: [],
          socialLinks: [],
          socialPlatforms: [],
        }}
      />,
    );
    expect(screen.getByText("social card")).toBeInTheDocument();
  });
});
