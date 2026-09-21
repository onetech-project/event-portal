import type { MockInstance } from "vitest";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { applyInvalidations } from "./apply-invalidations";
import { queryFamilies, queryKeys } from "@/lib/query-key";
import { getQueryClient } from "@/lib/query-client";

/**
 * The browser half of a post-write refresh
 * (frontend-architecture-refactor FR-005b-i).
 *
 * What is worth pinning here is not that it calls a method — it is the two
 * decisions that make the mechanism work at all: that a failure invalidates
 * nothing, and that a family is passed through as a prefix so it reaches pages
 * this action never saw.
 */
describe("applyInvalidations", () => {
  let invalidate: MockInstance<
    ReturnType<typeof getQueryClient>["invalidateQueries"]
  >;

  beforeEach(() => {
    invalidate = vi
      .spyOn(getQueryClient(), "invalidateQueries")
      .mockResolvedValue(undefined);
  });

  it("invalidates every key the action named", () => {
    applyInvalidations({
      status: "success",
      invalidates: [queryKeys.adminTicketTypes("evt-1"), queryKeys.events],
    });

    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["admin", "ticket-types", "evt-1"],
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["events"] });
  });

  it("passes a family through as a prefix, not an exact key", () => {
    applyInvalidations({
      status: "success",
      invalidates: [queryFamilies.adminEvents],
    });

    // Three segments, not four. The fourth is the query string a page was
    // fetched with, which the action cannot know — prefix matching is what
    // reaches page 2 and every filter. An exact key here would refresh whichever
    // page the author had open and silently leave the rest stale.
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: ["admin", "events", "list"],
    });
  });

  it("invalidates nothing when the write failed", () => {
    applyInvalidations({
      status: "error",
      message: "Refused.",
      invalidates: [queryFamilies.adminEvents],
    });

    // A refusal changed nothing. Discarding cached reads anyway would make every
    // rejected form submission refetch the screen behind it.
    expect(invalidate).not.toHaveBeenCalled();
  });

  it("does nothing for a result that names no keys", () => {
    applyInvalidations({ status: "success" });
    applyInvalidations({ status: "success", invalidates: [] });
    applyInvalidations(null);
    applyInvalidations(undefined);

    // Most guest actions and every lookup name nothing, and must stay free.
    expect(invalidate).not.toHaveBeenCalled();
  });
});
