import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The tenant and booth filters on the roster (spec 027 FR-198, FR-202, FR-203).
 *
 * The NETWORK is stubbed rather than the hook, deliberately: what is worth
 * asserting here is which request goes out and when — that nothing is fetched
 * before the reader opens the picker, and that a Super Admin's search reaches
 * the cross-event surface without an event. Mocking `useAdminOrganisationOptions`
 * would replace exactly the code under test with an assumption about it.
 */

const replace = vi.hoisted(() => vi.fn());
let query = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/super-admin/user-management",
  useSearchParams: () => new URLSearchParams(query),
}));

const { OrganisationFilter } = await import("./organisation-filter");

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
        Promise.resolve([
          { id: "t1", name: "Kopi Kita", event_name: "MANJO Jakarta" },
          { id: "t2", name: "Sate Pak Budi", event_name: "MANJO Bandung" },
        ]),
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = original;
  cleanup();
});

function renderFilter(over: Record<string, unknown> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <OrganisationFilter
        kind="tenants"
        value={undefined}
        superAdmin
        {...over}
      />
    </QueryClientProvider>,
  );
}

/** The request the picker sent, as parameters. */
function lastRequest() {
  const path = String(fetched.mock.calls.at(-1)?.[0] ?? "");
  return new URLSearchParams(path.split("?")[1] ?? "");
}

describe("OrganisationFilter", () => {
  /**
   * FR-198: lazy. Three filters that each loaded a list on mount would be the
   * bounded prefetch this row exists to replace, three times over.
   */
  it("fetches nothing until the picker is opened", async () => {
    renderFilter();

    await waitFor(() => expect(screen.getByText("All tenants")).toBeTruthy());
    expect(fetched).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(fetched).toHaveBeenCalled());
  });

  /**
   * FR-203: a Super Admin searches across every event, so the request names the
   * cross-event surface even with no event chosen. Inferring the surface from
   * `event_id` alone would send this one to `/admin/tenants`, whose event comes
   * from a session that has none.
   */
  it("asks the cross-event surface with no event chosen", async () => {
    renderFilter();

    await userEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(fetched).toHaveBeenCalled());

    expect(lastRequest().get("scope")).toBe("super-admin");
    expect(lastRequest().get("event_id")).toBeNull();
  });

  /** Choosing an event NARROWS the search rather than unlocking it. */
  it("scopes the search to the chosen event", async () => {
    renderFilter({ eventID: "e-1" });

    await userEvent.click(screen.getByRole("button"));
    await waitFor(() => expect(fetched).toHaveBeenCalled());

    expect(lastRequest().get("event_id")).toBe("e-1");
  });

  /**
   * FR-174: the choice lives in the address, and a new filter starts at page 1.
   *
   * The option reads "Kopi Kita — MANJO Jakarta": unscoped, each row is qualified
   * by its event, because two events may each have a booth called "Ring Toss"
   * and a picker showing that name twice cannot be used to choose between them
   * (FR-203).
   */
  it("writes the chosen tenant to the address and returns to the first page", async () => {
    query = "page=4&status=active";
    renderFilter();

    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(await screen.findByText(/Kopi Kita/));

    const next = new URLSearchParams(
      String(replace.mock.calls[0]?.[0]).split("?")[1],
    );
    expect(next.get("tenant_id")).toBe("t1");
    expect(next.get("status")).toBe("active");
    expect(next.get("page")).toBeNull();
  });

  /**
   * Every row a combobox offers SETS a filter, so clearing one needs a row of
   * its own — without it the roster can be narrowed and never widened again
   * except by editing the address, which is not a control.
   */
  it("offers a way back to all once something is chosen", async () => {
    query = "tenant_id=t1";
    renderFilter({ value: "t1" });

    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(
      await screen.findByRole("button", { name: /All tenants/ }),
    );

    expect(replace).toHaveBeenCalledWith("/super-admin/user-management");
  });

  /**
   * The options are searched, not prefetched, so a filter restored from the
   * address usually names something the picker has not loaded. Falling back to
   * the placeholder would say "All tenants" over a table narrowed to one.
   */
  it("names the chosen tenant it has not loaded", () => {
    renderFilter({ value: "t9", selectedLabel: "Warung Sederhana" });

    expect(screen.getByText("Warung Sederhana")).toBeTruthy();
    expect(screen.queryByText("All tenants")).toBeNull();
  });

  /** With no row on screen carrying the name, it still must not read as a UUID. */
  it("says something is chosen even when the name is unknown", () => {
    renderFilter({ value: "t9" });

    expect(screen.getByText("Selected tenant")).toBeTruthy();
    expect(screen.queryByText("t9")).toBeNull();
  });

  /** The booth half of the same control writes its own parameter. */
  it("writes booth_id when it is filtering booths", async () => {
    renderFilter({ kind: "booths" });

    await userEvent.click(screen.getByRole("button"));
    await userEvent.click(await screen.findByText(/Kopi Kita/));

    expect(String(replace.mock.calls[0]?.[0])).toContain("booth_id=t1");
  });
});
