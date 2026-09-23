import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { stubGlobal } from "@/lib/test/globals";
import { HeaderEventMark } from "./header-event-mark";
import type { EventBrand } from "@/types/event/event";

/**
 * The guest header's brand mark (spec 031 FR-004, FR-005, FR-007).
 *
 * The harness mirrors `help-link.test.tsx` exactly, because the component does:
 * both are client leaves that resolve the current event from a layout above
 * `events/[slug]/` and fall back totally when they cannot.
 */
const SLUG = "jive-2026";

// Mutable module-scope params. `{}` is what Next hands back on a page that
// names no single event — the event LIST and every dead end — which is the
// FR-005 case.
let params: Record<string, string> = { slug: SLUG };
vi.mock("next/navigation", () => ({
  useParams: () => params,
  usePathname: () => "/",
}));

function withBrand(brand: EventBrand) {
  stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify(brand), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
}

function withFailure() {
  stubGlobal(
    "fetch",
    vi.fn(async () => new Response("nope", { status: 500 })),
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

describe("HeaderEventMark", () => {
  it("shows the event's logo once it resolves", async () => {
    withBrand({ name: "JIVE 2026", logo_url: "https://cdn.example/l.png" });
    render(<HeaderEventMark />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByRole("img", { name: "JIVE 2026" })).toHaveAttribute(
        "src",
        "https://cdn.example/l.png",
      ),
    );
  });

  // FR-007: an event that never uploaded one still says whose event it is.
  it("falls back to the icon mark and the name for an event with no logo", async () => {
    withBrand({ name: "JIVE 2026", logo_url: null });
    render(<HeaderEventMark />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByText("JIVE 2026")).toBeInTheDocument(),
    );
    expect(screen.queryByRole("img", { name: "JIVE 2026" })).toBeNull();
  });

  /*
    FR-005. `/events` shares the `/events` prefix with every event-scoped page
    but names no event, so `useParams` returns `{}` and the query never runs.

    THE SUBTLETY THIS PINS: a disabled query in TanStack Query v5 sits at
    `status: "pending"` forever. A component that branched on `isPending` would
    hide the mark permanently on the listing and every dead end — which is why
    `HeaderEventMark` resolves from DATA presence alone and has no loading
    branch, exactly as `HelpLink` does.
  */
  it("shows the platform mark where no event is named", async () => {
    params = {};
    withBrand({ name: "JIVE 2026", logo_url: "https://cdn.example/l.png" });
    render(<HeaderEventMark />, { wrapper: Providers });

    expect(screen.getByRole("img", { name: "JIVE" })).toHaveAttribute(
      "src",
      "/brand/jive-logo-white.png",
    );
  });

  // The first paint, before the query lands. This is the transition SC-006 is
  // written about — the criterion speaks of the SETTLED state precisely because
  // this render exists and is correct.
  it("shows the platform mark before the event resolves", () => {
    withBrand({ name: "JIVE 2026", logo_url: "https://cdn.example/l.png" });
    render(<HeaderEventMark />, { wrapper: Providers });

    expect(screen.getByRole("img", { name: "JIVE" })).toHaveAttribute(
      "src",
      "/brand/jive-logo-white.png",
    );
  });

  // FR-016's shape on the web: a header that cannot resolve its event is never
  // broken and never empty.
  it("shows the platform mark when the read fails", async () => {
    withFailure();
    render(<HeaderEventMark />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByRole("img", { name: "JIVE" })).toBeInTheDocument(),
    );
  });
});
