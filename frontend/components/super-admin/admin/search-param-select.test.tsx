import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SearchParamSelect } from "./search-param-select";

/**
 * The filter that decides which rows the SERVER fetches (frontend-architecture-refactor FR-032d).
 *
 * The page it lands on is the other half, and it is the half that regressed
 * once already: this control copies the whole current query forward, so an
 * operator changing a filter on page 3 used to stay on `?page=3` — of a
 * different result set. Spec 021 FR-010 says a new filter starts at the
 * beginning, and nothing else in the tree enforces it for this control:
 * `useListParams` no longer has a filter setter, precisely so there is one
 * implementation rather than two.
 */

const replace = vi.hoisted(() => vi.fn());
let query = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/super-admin/orders",
  useSearchParams: () => new URLSearchParams(query),
}));

const OPTIONS = [
  { value: "PENDING", label: "PENDING" },
  { value: "PAID", label: "PAID" },
];

function renderFilter(value?: string) {
  return render(
    <SearchParamSelect
      label="Status"
      name="status"
      value={value}
      allLabel="All statuses"
      options={OPTIONS}
    />,
  );
}

async function choose(label: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("combobox", { name: "Status" }));
  await user.click(await screen.findByRole("option", { name: label }));
}

beforeEach(() => {
  replace.mockClear();
  query = "";
});

describe("SearchParamSelect", () => {
  it("returns to the first page when the filter changes (spec 021 FR-010)", async () => {
    query = "page=3&limit=50&status=PENDING";

    renderFilter("PENDING");
    await choose("PAID");

    expect(replace).toHaveBeenCalledTimes(1);
    const written = new URLSearchParams(
      String(replace.mock.calls[0][0]).split("?")[1] ?? "",
    );
    expect(written.get("status")).toBe("PAID");
    expect(written.has("page")).toBe(false);
    // The size is a preference, not a position: it survives.
    expect(written.get("limit")).toBe("50");
  });

  it("returns to the first page when the filter is cleared, too", async () => {
    query = "page=4&status=PAID";

    renderFilter("PAID");
    await choose("All statuses");

    const written = new URLSearchParams(
      String(replace.mock.calls[0][0]).split("?")[1] ?? "",
    );
    // Absent from the address rather than encoded as an empty value.
    expect(written.has("status")).toBe(false);
    expect(written.has("page")).toBe(false);
  });

  it("leaves every other filter alone", async () => {
    query = "page=2&status=PENDING&event_id=evt-1&search=halo";

    renderFilter("PENDING");
    await choose("PAID");

    const written = new URLSearchParams(
      String(replace.mock.calls[0][0]).split("?")[1] ?? "",
    );
    expect(written.get("event_id")).toBe("evt-1");
    expect(written.get("search")).toBe("halo");
  });
});

/**
 * What the TRIGGER says (FR-183).
 *
 * These options deliberately differ from the ones above: a value and a label
 * that are the same string cannot tell the two apart, and that coincidence is
 * exactly why this defect survived. The super-admin status filters map
 * `{ value, label: value }` and looked right; the event filters beside them map
 * `{ value: event.id, label: event.name }` and have been showing a UUID.
 */
const EVENTS = [
  { value: "018f0b2a-6f4d-7c19-9d2e-3a5c1b7e0f11", label: "Halo Fest" },
  { value: "018f0b2a-6f4d-7c19-9d2e-3a5c1b7e0f22", label: "Nusantara Expo" },
];

function renderEventFilter(
  value?: string,
  { labelled }: { labelled?: boolean } = { labelled: true },
) {
  return render(
    <SearchParamSelect
      label={labelled ? "Event" : undefined}
      name="event_id"
      value={value}
      allLabel="All events"
      options={EVENTS}
    />,
  );
}

describe("SearchParamSelect's trigger", () => {
  it("shows the selected option's LABEL, never its value", async () => {
    renderEventFilter(EVENTS[0].value);

    const trigger = await screen.findByRole("combobox", { name: "Event" });
    expect(trigger).toHaveTextContent("Halo Fest");
    expect(trigger).not.toHaveTextContent(EVENTS[0].value);
  });

  it("shows the all-label when nothing is selected", async () => {
    renderEventFilter(undefined);

    expect(
      await screen.findByRole("combobox", { name: "Event" }),
    ).toHaveTextContent("All events");
  });

  it("shows a value it has no option for AS IT IS, rather than as 'all'", async () => {
    // A stale link or a hand-edited address. Something is filtering the rows,
    // and rendering "All events" over it would explain an empty table as an
    // unfiltered one.
    renderEventFilter("018f0b2a-deleted");

    expect(
      await screen.findByRole("combobox", { name: "Event" }),
    ).toHaveTextContent("018f0b2a-deleted");
  });

  it("draws the label beside the control by default", async () => {
    renderEventFilter(EVENTS[0].value);

    expect(await screen.findByText("Event")).toBeInTheDocument();
  });

  it("still answers to a name with no label, derived from its parameter (FR-183)", async () => {
    const { container } = renderEventFilter(EVENTS[0].value, {
      labelled: false,
    });

    /*
      Nothing on the page says "Event", and the control is still called Event —
      taken from `event_id`, the parameter it owns. A caller cannot leave it
      anonymous by omitting a second prop, and a current value is not a name:
      this one reads "Halo Fest" and will read something else tomorrow.
    */
    expect(
      await screen.findByRole("combobox", { name: "Event" }),
    ).toHaveTextContent("Halo Fest");
    expect(screen.queryByText("Event")).toBeNull();

    /*
      And no EMPTY label box either. A `Field` given a blank string draws the
      label span and the column gap above it regardless, which says nothing and
      still pushes the select ~26px out of line with the search box it is meant
      to sit beside. The label element is absent here, not blank.
    */
    expect(container.querySelector("label")).toBeNull();
  });
});
