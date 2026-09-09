import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

/**
 * The event filter on the Super Admin's roster (spec 027 FR-202, FR-208).
 *
 * The PICKER is `EventCombobox`, tested beside it. What this file owns is the
 * ADDRESS: which parameter the choice is written to, and what else that change
 * resets — which is the failure worth catching. Leaving `tenant_id` behind would
 * filter the roster to a tenant that is not in the event the row now claims to
 * show: an empty table with every filter looking answered.
 */
const replace = mock();
let query = "";

mock.module("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/super-admin/user-management",
  useSearchParams: () => new URLSearchParams(query),
}));

const { EventFilter } = await import("./event-filter");

const fetched = mock();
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
          { id: "e1", name: "JIVE Jakarta" },
          { id: "e2", name: "JIVE Bandung" },
        ]),
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = original;
  cleanup();
});

function renderFilter(value?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <EventFilter value={value} />
    </QueryClientProvider>,
  );
}

const openIt = () => userEvent.click(screen.getByRole("button"));

describe("EventFilter", () => {
  it("fetches nothing until the picker is opened", async () => {
    renderFilter();

    await waitFor(() => expect(screen.getByText("All events")).toBeTruthy());
    expect(fetched).not.toHaveBeenCalled();

    await openIt();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
  });

  /**
   * FR-201's reasoning, applied to a filter rather than a form: the
   * organisations named in the address belong to the OLD event. Here the
   * consequence is a confusing view rather than a refused write, which is the
   * quieter and therefore worse failure.
   */
  it("drops the booth and tenant filters when the event changes", async () => {
    query = "event_id=e2&tenant_id=t1&booth_id=b1&status=active&page=3";
    renderFilter("e2");

    await openIt();
    await userEvent.click(await screen.findByText("JIVE Jakarta"));

    const next = new URLSearchParams(
      String(replace.mock.calls[0]?.[0]).split("?")[1],
    );
    expect(next.get("event_id")).toBe("e1");
    expect(next.get("tenant_id")).toBeNull();
    expect(next.get("booth_id")).toBeNull();
    expect(next.get("page")).toBeNull();
    // Status is not scoped by the event, so it survives the change.
    expect(next.get("status")).toBe("active");
  });

  /** Every row a combobox offers SETS a filter, so clearing one needs its own. */
  it("offers a way back to all events", async () => {
    query = "event_id=e1";
    renderFilter("e1");

    await openIt();
    await userEvent.click(
      await screen.findByRole("button", { name: /All events/ }),
    );

    expect(replace).toHaveBeenCalledWith("/super-admin/user-management");
  });
});
