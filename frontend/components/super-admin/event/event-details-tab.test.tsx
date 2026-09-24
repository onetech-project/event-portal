import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/super-admin/event/event-form", () => ({
  EventForm: ({ bannerPreviewUrl }: { bannerPreviewUrl?: string | null }) => (
    <div>
      event form
      <span data-testid="banner-preview">{bannerPreviewUrl ?? "none"}</span>
    </div>
  ),
}));
vi.mock("@/components/super-admin/event/activities-card", () => ({
  ActivitiesCard: () => <div>activities card</div>,
}));
vi.mock("@/components/super-admin/event/guest-stars-card", () => ({
  GuestStarsCard: () => <div>guest stars card</div>,
}));
vi.mock("@/components/super-admin/event/guidelines-card", () => ({
  GuidelinesCard: () => <div>guidelines card</div>,
}));
vi.mock("@/components/super-admin/event/terms-editor-card", () => ({
  TermsEditorCard: () => <div>terms card</div>,
}));

const { EventDetailsTab } = await import("./event-details-tab");

afterEach(cleanup);

const event = { id: "e-1", name: "Jazz Fest" } as never;
const content = {
  terms: null,
  activities: [],
  guestStars: [],
  guidelines: [],
  socialLinks: [],
  socialPlatforms: [],
};

describe("EventDetailsTab", () => {
  /** FR-251: the three sections moved here, below the form. */
  it("carries the form and the three event page sections", () => {
    render(<EventDetailsTab event={event} content={content} />);

    expect(screen.getByText("event form")).toBeInTheDocument();
    expect(screen.getByText("activities card")).toBeInTheDocument();
    expect(screen.getByText("guest stars card")).toBeInTheDocument();
    expect(screen.getByText("guidelines card")).toBeInTheDocument();
  });

  /** Spec 032 FR-021b: the page's signed banner link reaches the form. */
  it("forwards the uploaded banner's preview to the form", () => {
    render(
      <EventDetailsTab
        event={event}
        content={content}
        bannerPreviewUrl="https://store.test/b.png?X-Amz-Signature=s"
      />,
    );

    expect(screen.getByTestId("banner-preview").textContent).toBe(
      "https://store.test/b.png?X-Amz-Signature=s",
    );
  });

  it("forwards no preview when the page has none", () => {
    render(<EventDetailsTab event={event} content={content} />);

    expect(screen.getByTestId("banner-preview").textContent).toBe("none");
  });

  /** The terms stayed behind on their own tab. */
  it("does not carry the terms", () => {
    render(<EventDetailsTab event={event} content={content} />);

    expect(screen.queryAllByText("terms card").length).toBe(0);
  });

  /**
   * ═════════════════════════════════════════════════════════════════════════
   * THE TWO SAVE MODELS ARE STATED, NOT IMPLIED (trap 7).
   *
   * The form writes on Save; the three lists write per block. The failure this
   * guards against is an organiser filling the form, adding an activity, and
   * leaving — with the activity saved and the form discarded. Relying on them
   * to notice that one group has a Save button and the others do not is exactly
   * the reliance that fails.
   * ═════════════════════════════════════════════════════════════════════════
   */
  it("says which group saves together and which saves per entry", () => {
    render(<EventDetailsTab event={event} content={content} />);

    expect(
      screen.getByText(/saved together when you press Save changes/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /saved on its own, as soon as you add, change or remove/,
      ),
    ).toBeInTheDocument();
  });
});
