import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { stubGlobal } from "@/lib/test/globals";
import { HeaderEventMark } from "./header-event-mark";
import type { EventBrand } from "@/types/event/event";

/**
 * The guest header's brand mark (spec 031 FR-004, FR-005; spec 033 FR-005,
 * FR-006 — the platform mark and the no-logo fallback are both the Manjo mark).
 *
 * The harness mirrors `help-link.test.tsx` exactly, because the component does:
 * both are client leaves that resolve the current event from a layout above
 * `events/[slug]/` and fall back totally when they cannot.
 */
const SLUG = "manjo-2026";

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
    withBrand({ name: "MANJO 2026", logo_url: "https://cdn.example/l.png" });
    render(<HeaderEventMark />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByRole("img", { name: "MANJO 2026" })).toHaveAttribute(
        "src",
        "https://cdn.example/l.png",
      ),
    );
  });

  // Spec 033 FR-006: an event that never uploaded one wears the Manjo mark, and
  // nothing beside it — the event's name no longer accompanies the fallback.
  it("shows the Manjo mark alone for an event with no logo", async () => {
    withBrand({ name: "MANJO 2026", logo_url: null });
    render(<HeaderEventMark />, { wrapper: Providers });

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
    expect(screen.queryByText("MANJO 2026")).toBeNull();
    expect(screen.queryByRole("img", { name: "MANJO 2026" })).toBeNull();
  });

  /*
    SC-007: AN UNBRANDED EVENT'S HEADER NEVER VISIBLY CHANGES.

    The server render and the first client render have no data yet, so they
    show the platform mark; once the brand read lands with a null logo, the
    header shows the fallback. Spec 033 made those the SAME mark, and this pins
    that they are the same ELEMENT — same src, alt and classes — so there is
    nothing for a guest to watch swap. A difference here would be a flash on
    every unbranded event page.
  */
  it("renders identical markup before and after an unbranded event resolves", async () => {
    params = {};
    const before = render(<HeaderEventMark />, { wrapper: Providers });
    const unresolved = before.container.innerHTML;
    before.unmount();

    params = { slug: SLUG };
    withBrand({ name: "MANJO 2026", logo_url: null });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const after = render(<HeaderEventMark />, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await waitFor(() =>
      expect(client.getQueryCache().getAll()[0]?.state.status).toBe("success"),
    );

    expect(after.container.innerHTML).toBe(unresolved);
  });

  // R6: at 360px the listing's row (mark, Events tab, Help) overflows by ~52px
  // with the mark uncapped. The cap applies below `sm` only.
  it("caps the mark's width on narrow screens", () => {
    params = {};
    render(<HeaderEventMark />, { wrapper: Providers });

    const mark = screen.getByRole("img", { name: "Manjo" });
    expect(mark).toHaveClass("max-w-28");
    expect(mark).toHaveClass("sm:max-w-none");
    expect(mark).toHaveClass("h-13.75");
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
    withBrand({ name: "MANJO 2026", logo_url: "https://cdn.example/l.png" });
    render(<HeaderEventMark />, { wrapper: Providers });

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
  });

  // The first paint, before the query lands. This is the transition SC-006 is
  // written about — the criterion speaks of the SETTLED state precisely because
  // this render exists and is correct.
  it("shows the platform mark before the event resolves", () => {
    withBrand({ name: "MANJO 2026", logo_url: "https://cdn.example/l.png" });
    render(<HeaderEventMark />, { wrapper: Providers });

    expect(screen.getByRole("img", { name: "Manjo" })).toHaveAttribute(
      "src",
      "/brand/manjo.png",
    );
  });

  // FR-016's shape on the web: a header that cannot resolve its event is never
  // broken and never empty.
  it("shows the platform mark when the read fails", async () => {
    withFailure();
    render(<HeaderEventMark />, { wrapper: Providers });

    await waitFor(() =>
      expect(screen.getByRole("img", { name: "Manjo" })).toBeInTheDocument(),
    );
  });
});
