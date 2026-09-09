import { render, screen } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";

import { SearchParamInput } from "./search-param-input";

/**
 * What an admin's search box is CALLED (FR-183).
 *
 * `label` is optional here, exactly as it is on `SearchParamSelect` — but the
 * two derive a missing name differently, and the difference is the point of
 * these tests. A select owns a parameter that names the axis it filters
 * (`status` → "Status"); every search box in the console owns `query`, so the
 * select's rule would call three different boxes "Query". The placeholder is
 * already a written description of what to type, so it is the better name.
 */

mock.module("next/navigation", () => ({
  useRouter: () => ({ replace: mock() }),
  usePathname: () => "/admin/tenants",
  useSearchParams: () => new URLSearchParams(""),
}));

describe("SearchParamInput's accessible name", () => {
  it("draws the label when it is given one", () => {
    render(
      <SearchParamInput
        label="Find an order"
        name="search"
        value={undefined}
        placeholder="Order number, buyer name, or part of an email"
      />,
    );

    expect(screen.getByText("Find an order")).toBeInTheDocument();
  });

  it("falls back to the PLACEHOLDER when no label is given", () => {
    const { container } = render(
      <SearchParamInput
        name="query"
        value={undefined}
        placeholder="Search by tenant name or tenant number"
      />,
    );

    /*
      Not "Query". All three unlabelled boxes own `query`, so deriving from the
      parameter would give the tenant list a box called "Query" beside a select
      called "Status", and name the leaderboard's and the Overview's the same
      thing again. The placeholder says what to type and differs per screen.
    */
    expect(
      screen.getByRole("searchbox", {
        name: "Search by tenant name or tenant number",
      }),
    ).toBeInTheDocument();

    // Nothing on the page says it, and no empty label box stands in for it: a
    // blank label row still takes its height and shifts the control below it.
    expect(container.querySelector("label")).toBeNull();
  });

  it("falls back to the PARAMETER when there is no placeholder either", () => {
    // A box with neither must still not be anonymous.
    render(<SearchParamInput name="visitor_email" value={undefined} />);

    expect(
      screen.getByRole("searchbox", { name: "Visitor email" }),
    ).toBeInTheDocument();
  });

  it("prefers the label over the placeholder when both are present", () => {
    render(
      <SearchParamInput
        label="Find someone"
        name="search"
        value={undefined}
        placeholder="e.g. Halo, or example.com"
      />,
    );

    expect(
      screen.getByRole("searchbox", { name: /find someone/i }),
    ).toBeInTheDocument();
  });
});
