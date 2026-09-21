import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A filter whose options are a CLOSED SET (spec 027 FR-269).
 *
 * What this owns is the ADDRESS — which parameter the choice writes to, and
 * that `page` goes with it. The control itself is `AsyncCombobox`, tested
 * beside that file.
 *
 * THE ASSERTION THAT EARNS ITS KEEP is that a VALUE and its LABEL are different
 * strings: the type filter writes `package` while the screen reads "Bundle"
 * (FR-272), and a control that wrote the label would break every saved link.
 */
const replace = vi.hoisted(() => vi.fn());
let query = "";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/super-admin/attendees",
  useSearchParams: () => new URLSearchParams(query),
}));

const { ListFilterCombobox } = await import("./list-filter-combobox");

const KINDS = [
  { value: "package", label: "Bundle" },
  { value: "single", label: "Day Pass" },
] as const;

beforeEach(() => {
  replace.mockClear();
  query = "";
});

afterEach(cleanup);

function renderFilter(value?: string) {
  return render(
    <ListFilterCombobox
      name="type"
      value={value}
      options={KINDS}
      allLabel="All Tickets"
    />,
  );
}

const openIt = () => userEvent.click(screen.getByRole("button"));

/**
 * The names the OPEN list offers, trigger excluded.
 *
 * The trigger is a button too, and wears the placeholder when nothing is
 * chosen — so a page-wide button query cannot tell an option from the control
 * that opened it.
 */
function optionNames() {
  const list = document.querySelector(".overflow-y-auto");
  return Array.from(list?.querySelectorAll("button") ?? []).map((b) =>
    (b.textContent ?? "").trim(),
  );
}

/** The parameters written by the most recent navigation. */
function written() {
  return new URLSearchParams(String(replace.mock.calls[0]?.[0]).split("?")[1]);
}

describe("ListFilterCombobox", () => {
  it("offers every option without fetching anything", async () => {
    renderFilter();
    await openIt();

    expect(screen.getByRole("button", { name: "Bundle" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Day Pass" })).toBeTruthy();
  });

  it("writes the VALUE, not the label the reader saw", async () => {
    renderFilter();
    await openIt();
    await userEvent.click(screen.getByRole("button", { name: "Bundle" }));

    expect(written().get("type")).toBe("package");
  });

  it("drops the page, because page 4 of one filter is rarely page 4 of another", async () => {
    query = "type=single&page=4&status=USED";
    renderFilter("single");
    await openIt();
    await userEvent.click(screen.getByRole("button", { name: "Bundle" }));

    const next = written();
    expect(next.get("page")).toBeNull();
    // And it touches no filter but its own.
    expect(next.get("status")).toBe("USED");
  });

  /**
   * Every row a combobox offers SETS a filter, so clearing one needs its own —
   * and offering it when nothing is chosen would be a row that does nothing.
   */
  it("offers no clear row until something is chosen", async () => {
    renderFilter();
    await openIt();

    // SCOPED TO THE OPEN LIST. With nothing chosen the TRIGGER also reads "All
    // Tickets" — it is the placeholder — so a page-wide query matches it and
    // would pass whether or not a clear row existed.
    expect(optionNames()).toEqual(["Bundle", "Day Pass"]);
  });

  it("clears the filter through that row", async () => {
    renderFilter("package");
    await openIt();

    expect(optionNames()).toEqual(["All Tickets", "Bundle", "Day Pass"]);
    await userEvent.click(screen.getByRole("button", { name: "All Tickets" }));

    expect(written().get("type")).toBeNull();
  });
});
