import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Attendance Overview's Scanner filter (spec 027 FR-268, FR-269).
 *
 * Two things are worth pinning here and nowhere else:
 *
 *   - IT FETCHES NOTHING UNTIL OPENED. It is the only fetching filter on a page
 *     that already makes two requests before an operator touches anything.
 *   - THE SUPER ADMIN'S COPY WITH NO EVENT SAYS SO. "Nobody can scan here" and
 *     "choose an event first" are different claims, and an empty list makes the
 *     wrong one.
 */
const replace = vi.hoisted(() => vi.fn());
let query = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/super-admin/attendees",
  useSearchParams: () => new URLSearchParams(query),
}));

const { ScannerFilter } = await import("./scanner-filter");

const fetched = vi.fn();
const original = globalThis.fetch;

beforeEach(() => {
  replace.mockClear();
  fetched.mockClear();
  query = "";
  globalThis.fetch = ((path: string) => {
    fetched(path);
    return Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve({
          items: [
            { id: "u1", name: "Budi Santoso" },
            { id: "u2", name: "Sari Dewi" },
          ],
          page: 1,
          limit: 10,
          total: 2,
          total_pages: 1,
        }),
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = original;
  cleanup();
});

function renderFilter(
  over: Partial<React.ComponentProps<typeof ScannerFilter>> = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ScannerFilter
        scope="super-admin"
        eventId="e1"
        value={undefined}
        {...over}
      />
    </QueryClientProvider>,
  );
}

const openIt = () => userEvent.click(screen.getAllByRole("button")[0]!);

describe("ScannerFilter", () => {
  it("fetches nothing until the picker is opened", async () => {
    renderFilter();

    await waitFor(() => expect(screen.getByText("All Scanners")).toBeTruthy());
    expect(fetched).not.toHaveBeenCalled();

    await openIt();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
  });

  it("writes the chosen scanner to the address", async () => {
    renderFilter();
    await openIt();
    await userEvent.click(await screen.findByText("Budi Santoso"));

    const next = new URLSearchParams(
      String(replace.mock.calls[0]?.[0]).split("?")[1],
    );
    expect(next.get("scanned_by")).toBe("u1");
    expect(next.get("page")).toBeNull();
  });

  /**
   * THE EVENT NARROWS; IT DOES NOT GATE (decided 2026-09-14).
   *
   * This asserted the opposite until then — with no event the control refused to
   * load and said "Choose an event first" over an empty list. A filter that will
   * not open until another filter is set reads as broken, so a Super Admin who
   * has chosen no event now sees every event's scanners.
   */
  it("opens with every scanner when no event is chosen", async () => {
    renderFilter({ eventId: undefined });
    await openIt();

    await waitFor(() => expect(fetched).toHaveBeenCalled());
    // And it asks for all of them rather than for one event's.
    expect(String(fetched.mock.calls[0]?.[0])).not.toContain("event_id");
  });

  it("narrows to the event once one is chosen", async () => {
    renderFilter({ eventId: "e1" });
    await openIt();

    await waitFor(() => expect(fetched).toHaveBeenCalled());
    expect(String(fetched.mock.calls[0]?.[0])).toContain("event_id=e1");
  });

  /**
   * The Admin's copy takes its event from the SESSION, so it can answer with no
   * event prop at all — and must, or their filter would never load.
   */
  it("answers without an event on the Admin's copy", async () => {
    renderFilter({ scope: "admin", eventId: undefined });
    await openIt();

    await waitFor(() => expect(fetched).toHaveBeenCalled());
    expect(String(fetched.mock.calls[0]?.[0])).toContain(
      "/api/admin/attendees/scanners",
    );
  });

  /**
   * A value restored from the address arrives before any page has loaded, and a
   * UUID names nobody.
   */
  it("names the chosen scanner rather than showing an id", async () => {
    query = "scanned_by=u1";
    renderFilter({ value: "u1", selectedLabel: "Budi Santoso" });

    await waitFor(() => expect(screen.getByText("Budi Santoso")).toBeTruthy());
    expect(screen.queryByText("u1")).toBeNull();
  });
});
