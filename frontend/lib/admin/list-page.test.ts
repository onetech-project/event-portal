import { describe, expect, it } from "bun:test";

import { emptyPage, readListPage } from "./list-page";

describe("readListPage", () => {
  it("sends page and limit even when the address names neither", () => {
    // The API's own defaults would do, but an explicit pair is what lets the
    // pager render correctly on first paint — before any response has arrived.
    const { search } = readListPage({});

    expect(search).toContain("page=1");
    expect(search).toContain("limit=10");
  });

  it("passes a search through as `query`", () => {
    const { search, query } = readListPage({ query: "kopi" });

    expect(search).toContain("query=kopi");
    expect(query).toBe("kopi");
  });

  it("treats an empty search box as no search at all", () => {
    // `?query=` is an empty box, not a search for the empty string — which
    // would match every row and read as a filter that silently did nothing.
    const { search, query } = readListPage({ query: "" });

    expect(search).not.toContain("query=");
    expect(query).toBe("");
  });

  it("drops a whitespace-only search", () => {
    const { search } = readListPage({ query: "   " });

    expect(search).not.toContain("query=");
  });

  it("carries every other filter through untouched", () => {
    // A filter belongs to the list that declares it. This function has no
    // business knowing which are valid, so it must not drop the ones it does
    // not recognise.
    const { search } = readListPage({ status: "PAID", source: "TENANT_SALE" });

    expect(search).toContain("status=PAID");
    expect(search).toContain("source=TENANT_SALE");
  });

  it("takes the FIRST value when a key is repeated", () => {
    // `?page=2&page=9` arrives as an array. The address and the rows have to
    // agree about what is on screen, so one of them has to win and it is the
    // same one `readListParams` picks for the controls.
    const { page } = readListPage({ page: ["2", "9"] });

    expect(page).toBe(2);
  });

  it("corrects a nonsense page rather than refusing it", () => {
    // A bad page number means a position drifted — after a deletion, or from a
    // stale bookmark — and the useful answer is the nearest real page.
    expect(readListPage({ page: "-4" }).page).toBe(1);
    expect(readListPage({ page: "abc" }).page).toBe(1);
  });

  it("caps an oversized limit", () => {
    // "No page size at all" is the failure paging exists to remove, so an
    // off-menu request is clamped rather than honoured.
    const { limit, search } = readListPage({ limit: "5000" });

    expect(limit).toBe(100);
    expect(search).toContain("limit=100");
  });

  it("starts the query string with `?` so it appends to a path", () => {
    // The callers write `/admin/tenants${search}`. A missing `?` would silently
    // produce `/admin/tenantspage=1`, which is a 404 rather than a bad filter.
    expect(readListPage({}).search.startsWith("?")).toBe(true);
  });
});

describe("emptyPage", () => {
  it("keeps the requested limit so the size control still reads right", () => {
    const page = emptyPage<string>(50);

    expect(page).toEqual({
      items: [],
      page: 1,
      limit: 50,
      total: 0,
      total_pages: 0,
    });
  });
});
