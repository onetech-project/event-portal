import { describe, expect, it } from "bun:test";

import { features } from "./features";

/*
 * v9 registration fails at RUNTIME, not at build.
 *
 * A column naming a filter or sort function that was never registered does not
 * fail to compile — the function is simply absent and the behaviour silently
 * does nothing. These assertions are the only thing between a dropped
 * registration and a filter box that stops filtering with no error anywhere.
 */
describe("data table features", () => {
  it("registers every row model the tables rely on", () => {
    expect(features.filteredRowModel).toBeDefined();
    expect(features.paginatedRowModel).toBeDefined();
    expect(features.sortedRowModel).toBeDefined();
  });

  it("registers the filter and sort functions columns name by string", () => {
    expect(features.filterFns).toHaveProperty("includesString");
    // `basic` as well as the string sorts: a numeric column sorted with
    // `alphanumeric` orders 10 before 9.
    for (const name of ["alphanumeric", "basic", "text"]) {
      expect(features.sortFns).toHaveProperty(name);
      expect(
        typeof features.sortFns[name as keyof typeof features.sortFns],
      ).toBe("function");
    }
  });

  it("registers the opt-in features themselves", () => {
    expect(features.columnFilteringFeature).toBeDefined();
    expect(features.columnVisibilityFeature).toBeDefined();
    expect(features.rowPaginationFeature).toBeDefined();
    expect(features.rowSelectionFeature).toBeDefined();
    expect(features.rowSortingFeature).toBeDefined();
  });
});
