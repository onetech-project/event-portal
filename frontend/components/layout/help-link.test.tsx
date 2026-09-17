import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, mock } from "bun:test";
import { stubGlobal } from "@/lib/test/globals";

import { HelpLink } from "./help-link";
import { OPERATOR_WHATSAPP_URL } from "@/lib/social";
import type { EventSocialLink } from "@/types/event/event";

/**
 * The header's Help link (spec 024 US2).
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

describe("HelpLink", () => {
  // FR-020's three destinations. All asserted on the HREF: the WhatsApp glyph is
  // aria-hidden and the accessible name is just "Help", so nothing visible
  // distinguishes them.
  it("points at the event's WhatsApp when it has one", async () => {
    withEvent([INSTAGRAM, WHATSAPP]);
    render(<HelpLink />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
        "href",
        WHATSAPP.url,
      ),
    );
  });

  it("falls back to the operator's number on an event without WhatsApp", async () => {
    withEvent([INSTAGRAM]);
    render(<HelpLink />, { wrapper: Providers });

    // Awaited rather than asserted immediately: the fallback is also the initial
    // value, so an un-awaited pass would prove nothing about the loaded state.
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /help/i })).toBeInTheDocument(),
    );
    expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
      "href",
      OPERATOR_WHATSAPP_URL,
    );
  });

  // THE REGRESSION THIS FILE EXISTS FOR. `useEventSocialLinks("")` is disabled on
  // every non-event page, and a disabled query in TanStack Query v5 reports
  // `pending` FOREVER. A component branching on `isPending` would render a
  // spinner or a dead link on the homepage permanently — which FR-020 forbids
  // ("never absent, never inert, never a dead link"). Asserting the href renders
  // SYNCHRONOUSLY, with no await, is what pins that.
  it("renders the operator's number immediately on a non-event page", () => {
    params = {};
    stubGlobal(
      "fetch",
      mock(async () => {
        throw new Error("must not fetch");
      }),
    );

    render(<HelpLink />, { wrapper: Providers });

    expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
      "href",
      OPERATOR_WHATSAPP_URL,
    );
  });

  it("falls back rather than emitting a dead link when the event's WhatsApp URL is malformed", async () => {
    withEvent([{ ...WHATSAPP, url: "not a url" }]);
    render(<HelpLink />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByRole("link", { name: /help/i })).toBeInTheDocument(),
    );
    expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
      "href",
      OPERATOR_WHATSAPP_URL,
    );
  });

  it("refuses a javascript: URL and falls back", async () => {
    withEvent([{ ...WHATSAPP, url: "javascript:alert(1)" }]);
    render(<HelpLink />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByRole("link", { name: /help/i })).toBeInTheDocument(),
    );
    expect(screen.getByRole("link", { name: /help/i })).toHaveAttribute(
      "href",
      OPERATOR_WHATSAPP_URL,
    );
  });
});
