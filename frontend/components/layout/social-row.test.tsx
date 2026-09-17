import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal } from "@/lib/test/globals";

import { SocialRow } from "./social-row";
import type { EventSocialLink } from "@/types/event/event";

/**
 * The footer's social row (spec 024 US1/US3).
 *
 * Split from one `site-chrome` file so each test sits beside its own subject,
 * which the directory contract requires (frontend-architecture-refactor FR-034).
 */
const SLUG = "jive-2026";

// Mutable module-scope params, the same shape event-frame.test.tsx uses for
// usePathname. `{}` is what Next actually hands back on a non-event page — the
// homepage, the event LIST, and ticket lookup all resolve no slug.
let params: Record<string, string> = { slug: SLUG };
mock.module("next/navigation", () => ({
  useParams: () => params,
  usePathname: () => "/",
}));

const INSTAGRAM: EventSocialLink = {
  id: "aaaaaaaa-0000-0000-0000-000000000001",
  platform_id: 2,
  platform_name: "Instagram",
  icon: "brand:instagram",
  url: "https://instagram.com/jive-expo",
  username: "",
  leaderboard: false,
};

const YOUTUBE: EventSocialLink = {
  id: "aaaaaaaa-0000-0000-0000-000000000003",
  platform_id: 4,
  platform_name: "YouTube",
  icon: "brand:youtube",
  url: "https://youtube.com/@uat",
  username: "",
  leaderboard: false,
};

const WHATSAPP: EventSocialLink = {
  id: "aaaaaaaa-0000-0000-0000-000000000002",
  platform_id: 1,
  platform_name: "WhatsApp",
  icon: "brand:whatsapp",
  url: "https://wa.me/628111222333",
  username: "",
  leaderboard: false,
};

/**
 * The chrome reads this application's own `/api/events/{slug}/social`, which
 * answers with the links already unwrapped — no envelope to peel (frontend-architecture-refactor
 * FR-005).
 */
function withEvent(links: EventSocialLink[]) {
  stubGlobal(
    "fetch",
    mock(
      async () =>
        new Response(JSON.stringify(links), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
}

function Providers({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  params = { slug: SLUG };
});

describe("SocialRow", () => {
  it("renders one mark per link, each opening its URL in a new tab", async () => {
    withEvent([YOUTUBE, INSTAGRAM]);
    render(<SocialRow />, { wrapper: Providers });

    const instagram = await screen.findByRole("link", { name: "Instagram" });
    expect(instagram).toHaveAttribute("href", INSTAGRAM.url);
    expect(instagram).toHaveAttribute("target", "_blank");
    expect(instagram).toHaveAttribute("rel", "noreferrer");

    expect(screen.getByRole("link", { name: "YouTube" })).toHaveAttribute(
      "href",
      YOUTUBE.url,
    );
  });

  // FR-021a. WhatsApp belongs to the header's Help link on an event page;
  // drawing it here too would put one channel on screen twice and demote Help
  // from the support route to one option among several.
  it("omits WhatsApp, which the header already carries", async () => {
    withEvent([WHATSAPP, INSTAGRAM]);
    render(<SocialRow />, { wrapper: Providers });

    await screen.findByRole("link", { name: "Instagram" });
    expect(
      screen.queryByRole("link", { name: "WhatsApp" }),
    ).not.toBeInTheDocument();
  });

  // The event HAS a link, and the footer is still empty. Written as its own
  // scenario because it reads like a bug to anyone who has not seen FR-021a.
  it("renders nothing when the only link is WhatsApp", async () => {
    withEvent([WHATSAPP]);
    const { container } = render(<SocialRow />, { wrapper: Providers });

    await waitFor(() =>
      expect(container.querySelector("ul")).not.toBeInTheDocument(),
    );
    expect(container).toBeEmptyDOMElement();
  });

  // FR-022: no empty placeholder. An empty <ul> would still take its flex slot
  // and shift the copyright line.
  it("renders NOTHING for an event with no links", async () => {
    withEvent([]);
    const { container } = render(<SocialRow />, { wrapper: Providers });

    await waitFor(() =>
      expect(container.querySelector("ul")).not.toBeInTheDocument(),
    );
    expect(container).toBeEmptyDOMElement();
  });

  // FR-023. This is the homepage / event-list / ticket-lookup case, and it must
  // hold SYNCHRONOUSLY — there is no event to wait for.
  it("renders nothing on a non-event page", () => {
    params = {};
    stubGlobal(
      "fetch",
      mock(async () => {
        throw new Error("must not fetch");
      }),
    );

    const { container } = render(<SocialRow />, { wrapper: Providers });

    expect(container).toBeEmptyDOMElement();
  });

  it("drops a link whose URL is unusable rather than rendering a dead mark", async () => {
    withEvent([INSTAGRAM, { ...YOUTUBE, url: "javascript:alert(1)" }]);
    render(<SocialRow />, { wrapper: Providers });

    await screen.findByRole("link", { name: "Instagram" });
    expect(
      screen.queryByRole("link", { name: "YouTube" }),
    ).not.toBeInTheDocument();
  });
});
