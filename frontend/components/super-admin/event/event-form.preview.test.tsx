/**
 * The Super Admin event form's BANNER PREVIEW (spec 032 FR-021b).
 *
 * Split out of `event-form.test.tsx`, which reached the 500-line cap: this is a
 * self-contained subject with its own fixture, and the parent file is about the
 * form's two save modes.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Which workspace saves comes from the ADDRESS (spec 030).
const pathname = "/super-admin/events/e1";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => pathname,
  useParams: () => ({ id: "e1" }),
  useSearchParams: () => new URLSearchParams(),
}));
const createEvent = vi.fn(
  async () => ({ status: "success", eventId: "new-1" }) as never,
);
const updateEvent = vi.fn(async () => ({ status: "success" }) as never);
vi.mock("@/services/event/save-event", () => ({
  createEvent,
  updateEvent,
}));
vi.mock("@/lib/client/apply-invalidations", () => ({
  applyInvalidations: () => {},
}));
vi.mock("@/lib/event/upload-brand-asset", () => ({
  uploadBrandImage: async () => ({ ok: true }) as never,
  BRAND_UPLOAD_FAILED: "The image did not upload.",
}));

const { EventForm } = await import("./event-form");

afterEach(cleanup);
beforeEach(() => {
  createEvent.mockClear();
  updateEvent.mockClear();
});

const event = {
  id: "e1",
  name: "Jazz Fest",
  slug: "jazz-fest",
  description: "<p>Nightly</p>",
  venue: "Balai Sarbini",
  address: "Jakarta",
  start_date: "2026-09-20T09:00:00Z",
  end_date: "2026-09-30T17:00:00Z",
  banner_url: "https://cdn.example/banner.png",
  status: "DRAFT",
  scale: 30000,
  brand_primary_color: null,
  created_at: null,
  updated_at: null,
} as never;

/**
 * Spec 032 FR-021b: the banner PREVIEW shows the uploaded banner, and the
 * banner VALUE the form saves stays the stored column. A signed link written into
 * `events.banner_url` would stop working within a week.
 */
describe("EventForm banner preview", () => {
  const signed =
    "https://store.test/ticketing/event/e1/2026-09-24/b.png?X-Amz-Signature=sig";

  it("previews the uploaded banner when the page supplies one", () => {
    render(<EventForm event={event} bannerPreviewUrl={signed} />);

    expect(screen.getByAltText("Current Banner").getAttribute("src")).toBe(
      signed,
    );
  });

  it("falls back to the stored banner URL without a preview", () => {
    render(<EventForm event={event} />);

    expect(screen.getByAltText("Current Banner").getAttribute("src")).toBe(
      "https://cdn.example/banner.png",
    );
  });

  /*
    The absent preview arrives as an EMPTY STRING, not undefined.

    That is the shape this form was actually given: the brand GET answered
    `{"url":""}` for an event with no uploaded banner, and the page's
    `view.url ?? null` kept it — `""` is falsy but not nullish. It then
    short-circuited `bannerPreviewUrl ?? event?.banner_url`, so an event with a
    typed `events.banner_url` and no upload previewed NOTHING.

    Fixed on both sides — the API answers `null` now, and the page guards with
    `||` — and pinned here because the props are where the breakage was visible.
  */
  it("falls back to the stored banner URL when the preview is an empty string", () => {
    render(<EventForm event={event} bannerPreviewUrl="" />);

    expect(screen.getByAltText("Current Banner").getAttribute("src")).toBe(
      "https://cdn.example/banner.png",
    );
  });

  it("never saves the preview into the banner URL", async () => {
    render(<EventForm event={event} bannerPreviewUrl={signed} />);

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateEvent).toHaveBeenCalled());

    const [, , values] = updateEvent.mock.calls[0] as unknown as [
      string,
      string,
      { bannerUrl: string },
    ];
    expect(values.bannerUrl).toBe("https://cdn.example/banner.png");
    expect(JSON.stringify(values)).not.toContain("X-Amz-Signature");
  });
});
