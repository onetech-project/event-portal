import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import { EventCombobox } from "./event-combobox";

/**
 * The shared event picker (spec 027 FR-208).
 *
 * The NETWORK is stubbed rather than the hook: what is worth asserting is which
 * request goes out and when — nothing before the control is opened, a page of
 * ten after, and the next page on scroll. Mocking the hook would replace exactly
 * that with an assumption about it.
 */
const fetched = mock();
const original = globalThis.fetch;

/** Enough events to fill two pages and leave a short third. */
const ALL = Array.from({ length: 24 }, (_, i) => ({
  id: `e${i + 1}`,
  name: `Event ${String(i + 1).padStart(2, "0")}`,
}));

beforeEach(() => {
  fetched.mockClear();
  globalThis.fetch = ((path: string) => {
    fetched(path);
    const url = new URL(String(path), "http://app.test");
    const page = Number(url.searchParams.get("page") ?? "1");
    const limit = Number(url.searchParams.get("limit") ?? "10");
    const needle = (url.searchParams.get("query") ?? "").toLowerCase();
    const matching = ALL.filter((e) => e.name.toLowerCase().includes(needle));
    return Promise.resolve({
      ok: true,
      json: () =>
        Promise.resolve(matching.slice((page - 1) * limit, page * limit)),
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = original;
  cleanup();
});

function renderBox(over: Record<string, unknown> = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <EventCombobox value="" onChange={() => {}} {...over} />
    </QueryClientProvider>,
  );
}

const openIt = () => userEvent.click(screen.getByRole("button"));

describe("EventCombobox", () => {
  /** Lazy: the catalogue used to be fetched eagerly, for a control most opens never touch. */
  it("fetches nothing until it is opened", async () => {
    renderBox();
    expect(fetched).not.toHaveBeenCalled();

    await openIt();
    await waitFor(() => expect(fetched).toHaveBeenCalled());
  });

  /** A PAGE of ten, not the whole catalogue. */
  it("asks for one small page", async () => {
    renderBox();
    await openIt();
    await waitFor(() => expect(fetched).toHaveBeenCalled());

    const asked = new URLSearchParams(
      String(fetched.mock.calls[0]?.[0]).split("?")[1],
    );
    expect(asked.get("page")).toBe("1");
    expect(asked.get("limit")).toBe("10");
    expect(await screen.findByText("Event 01")).toBeTruthy();
    expect(screen.queryByText("Event 11")).toBeNull();
  });

  /** The search is the SERVER's now — the endpoint took no query at all before. */
  it("sends the typed term to the server", async () => {
    renderBox();
    await openIt();
    await screen.findByText("Event 01");

    await userEvent.type(screen.getByLabelText("Choose an event"), "Event 13");

    await waitFor(
      () =>
        expect(
          fetched.mock.calls.some((c) =>
            String(c[0]).includes("query=Event+13"),
          ),
        ).toBe(true),
      { timeout: 2000 },
    );
  });

  /** Every event is reachable by scrolling, not only by typing. */
  it("asks for the next page when the list is scrolled to the bottom", async () => {
    const { container } = renderBox();
    await openIt();
    await screen.findByText("Event 01");

    const list = container.ownerDocument.querySelector(".overflow-y-auto");
    expect(list).toBeTruthy();
    Object.defineProperty(list!, "scrollHeight", {
      value: 400,
      configurable: true,
    });
    Object.defineProperty(list!, "clientHeight", {
      value: 200,
      configurable: true,
    });
    Object.defineProperty(list!, "scrollTop", {
      value: 200,
      configurable: true,
    });
    list!.dispatchEvent(new Event("scroll", { bubbles: true }));

    expect(await screen.findByText("Event 11")).toBeTruthy();
    expect(
      fetched.mock.calls.some((c) => String(c[0]).includes("page=2")),
    ).toBe(true);
  });

  /**
   * Every row a combobox offers SETS a value, so clearing one needs a row of its
   * own — but only where "none" is a legitimate answer. The roster's filter
   * passes a label; the wizard's placement picker does not, because an account
   * must be placed on an event.
   */
  it("offers a clear row when the caller allows one", async () => {
    renderBox({ value: "e1", clearLabel: "All events" });
    await openIt();

    expect(
      await screen.findByRole("button", { name: /All events/ }),
    ).toBeTruthy();
  });

  /*
    A SEPARATE test rather than a second half, because Base UI portals its list
    to <body> and `unmount()` does not always take it with it — two renders in
    one test left two lists on screen and every query found duplicates.
  */
  it("offers no clear row when the caller allows none", async () => {
    renderBox({ value: "e1" });
    await openIt();
    // Anchored on a row that appears ONLY in the list: "Event 01" is also the
    // trigger's label once loaded, since e1 is the chosen value.
    await screen.findByText("Event 02");

    expect(screen.queryByRole("button", { name: /All events/ })).toBeNull();
  });

  /** The caller needs the NAME: the wizard shows the event on its summary. */
  it("reports the chosen event's id and name", async () => {
    const onChange = mock();
    renderBox({ onChange });
    await openIt();
    await userEvent.click(await screen.findByText("Event 02"));

    expect(onChange).toHaveBeenCalledWith("e2", "Event 02");
  });
});
