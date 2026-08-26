import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HelpLink } from "./help-link";
import { SocialRow } from "./social-row";
import { OPERATOR_WHATSAPP_URL } from "@/lib/social";
import type { EventDetail, EventSocialLink } from "@/lib/types";

const SLUG = "jive-2026";

// Mutable module-scope params, the same shape event-frame.test.tsx uses for
// usePathname. `{}` is what Next actually hands back on a non-event page — the
// homepage, the event LIST, and ticket lookup all resolve no slug.
let params: Record<string, string> = { slug: SLUG };
vi.mock("next/navigation", () => ({
  useParams: () => params,
  usePathname: () => "/",
}));

const EVENT_BASE: EventDetail = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Jive Jakarta 2026",
  slug: SLUG,
  venue: "JIExpo",
  address: "Kemayoran",
  start_date: new Date(Date.now() + 3 * 86_400_000).toISOString(),
  end_date: new Date(Date.now() + 4 * 86_400_000).toISOString(),
  banner_url: null,
  description: null,
  scale: null,
  activities: [],
  guest_stars: [],
  guidelines: [],
  social_links: [],
  has_terms: true,
};

const INSTAGRAM: EventSocialLink = {
  id: "aaaaaaaa-0000-0000-0000-000000000001",
  platform_id: 2,
  platform_name: "Instagram",
  icon: "brand:instagram",
  url: "https://instagram.com/jive-expo",
};

const YOUTUBE: EventSocialLink = {
  id: "aaaaaaaa-0000-0000-0000-000000000003",
  platform_id: 4,
  platform_name: "YouTube",
  icon: "brand:youtube",
  url: "https://youtube.com/@uat",
};

const WHATSAPP: EventSocialLink = {
  id: "aaaaaaaa-0000-0000-0000-000000000002",
  platform_id: 1,
  platform_name: "WhatsApp",
  icon: "brand:whatsapp",
  url: "https://wa.me/628111222333",
};

function envelope(data: unknown) {
  return new Response(JSON.stringify({ code: 200000, message: "Success", data }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function withEvent(links: EventSocialLink[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => envelope({ ...EVENT_BASE, social_links: links })),
  );
}

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  params = { slug: SLUG };
  vi.unstubAllGlobals();
});

describe("HelpLink", () => {
  // FR-020's three destinations. All asserted on the HREF: the WhatsApp glyph is
  // aria-hidden and the accessible name is just "Help", so nothing visible
  // distinguishes them.
  it("points at the event's WhatsApp when it has one", async () => {
    withEvent([INSTAGRAM, WHATSAPP]);
    render(<HelpLink />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute("href", WHATSAPP.url),
    );
  });

  it("falls back to the operator's number on an event without WhatsApp", async () => {
    withEvent([INSTAGRAM]);
    render(<HelpLink />, { wrapper: Providers });

    // Awaited rather than asserted immediately: the fallback is also the initial
    // value, so an un-awaited pass would prove nothing about the loaded state.
    await waitFor(() => expect(screen.getByRole("link", { name: /help/i })).toBeInTheDocument());
    expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
      "href",
      OPERATOR_WHATSAPP_URL,
    );
  });

  // THE REGRESSION THIS FILE EXISTS FOR. `useEventBySlug("")` is disabled on
  // every non-event page, and a disabled query in TanStack Query v5 reports
  // `pending` FOREVER. A component branching on `isPending` would render a
  // spinner or a dead link on the homepage permanently — which FR-020 forbids
  // ("never absent, never inert, never a dead link"). Asserting the href renders
  // SYNCHRONOUSLY, with no await, is what pins that.
  it("renders the operator's number immediately on a non-event page", () => {
    params = {};
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("must not fetch"); }));

    render(<HelpLink />, { wrapper: Providers });

    expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
      "href",
      OPERATOR_WHATSAPP_URL,
    );
  });

  it("falls back rather than emitting a dead link when the event's WhatsApp URL is malformed", async () => {
    withEvent([{ ...WHATSAPP, url: "not a url" }]);
    render(<HelpLink />, { wrapper: Providers });

    await waitFor(() => expect(screen.getByRole("link", { name: /help/i })).toBeInTheDocument());
    expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
      "href",
      OPERATOR_WHATSAPP_URL,
    );
  });

  it("refuses a javascript: URL and falls back", async () => {
    withEvent([{ ...WHATSAPP, url: "javascript:alert(1)" }]);
    render(<HelpLink />, { wrapper: Providers });

    await waitFor(() => expect(screen.getByRole("link", { name: /help/i })).toBeInTheDocument());
    expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
      "href",
      OPERATOR_WHATSAPP_URL,
    );
  });
});

describe("SocialRow", () => {
  it("renders one mark per link, each opening its URL in a new tab", async () => {
    withEvent([YOUTUBE, INSTAGRAM]);
    render(<SocialRow />, { wrapper: Providers });

    const instagram = await screen.findByRole("link", { name: "Instagram" });
    expect(instagram).toHaveAttribute("href", INSTAGRAM.url);
    expect(instagram).toHaveAttribute("target", "_blank");
    expect(instagram).toHaveAttribute("rel", "noreferrer");

    expect(screen.getByRole("link", { name: "YouTube" })).toHaveAttribute("href", YOUTUBE.url);
  });

  // FR-021a. WhatsApp belongs to the header's Help link on an event page;
  // drawing it here too would put one channel on screen twice and demote Help
  // from the support route to one option among several.
  it("omits WhatsApp, which the header already carries", async () => {
    withEvent([WHATSAPP, INSTAGRAM]);
    render(<SocialRow />, { wrapper: Providers });

    await screen.findByRole("link", { name: "Instagram" });
    expect(screen.queryByRole("link", { name: "WhatsApp" })).not.toBeInTheDocument();
  });

  // The event HAS a link, and the footer is still empty. Written as its own
  // scenario because it reads like a bug to anyone who has not seen FR-021a.
  it("renders nothing when the only link is WhatsApp", async () => {
    withEvent([WHATSAPP]);
    const { container } = render(<SocialRow />, { wrapper: Providers });

    await waitFor(() => expect(container.querySelector("ul")).not.toBeInTheDocument());
    expect(container).toBeEmptyDOMElement();
  });

  // FR-022: no empty placeholder. An empty <ul> would still take its flex slot
  // and shift the copyright line.
  it("renders NOTHING for an event with no links", async () => {
    withEvent([]);
    const { container } = render(<SocialRow />, { wrapper: Providers });

    await waitFor(() => expect(container.querySelector("ul")).not.toBeInTheDocument());
    expect(container).toBeEmptyDOMElement();
  });

  // FR-023. This is the homepage / event-list / ticket-lookup case, and it must
  // hold SYNCHRONOUSLY — there is no event to wait for.
  it("renders nothing on a non-event page", () => {
    params = {};
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("must not fetch"); }));

    const { container } = render(<SocialRow />, { wrapper: Providers });

    expect(container).toBeEmptyDOMElement();
  });

  it("drops a link whose URL is unusable rather than rendering a dead mark", async () => {
    withEvent([INSTAGRAM, { ...YOUTUBE, url: "javascript:alert(1)" }]);
    render(<SocialRow />, { wrapper: Providers });

    await screen.findByRole("link", { name: "Instagram" });
    expect(screen.queryByRole("link", { name: "YouTube" })).not.toBeInTheDocument();
  });
});
