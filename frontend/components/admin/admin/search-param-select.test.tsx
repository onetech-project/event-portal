import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, mock } from "bun:test";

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

const replace = mock();
let query = "";

mock.module("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/admin/orders",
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
    query = "page=3&page_size=50&status=PENDING";

    renderFilter("PENDING");
    await choose("PAID");

    expect(replace).toHaveBeenCalledTimes(1);
    const written = new URLSearchParams(
      String(replace.mock.calls[0][0]).split("?")[1] ?? "",
    );
    expect(written.get("status")).toBe("PAID");
    expect(written.has("page")).toBe(false);
    // The size is a preference, not a position: it survives.
    expect(written.get("page_size")).toBe("50");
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
