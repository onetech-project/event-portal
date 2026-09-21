import { beforeEach, describe, expect, it, vi } from "vitest";

import * as actualLibServerApi from "@/lib/server/api";

const adminFetch = vi.hoisted(() => vi.fn());
const readSessionToken = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock("@/lib/server/api", async () => {
  const actual =
    await vi.importActual<typeof actualLibServerApi>("@/lib/server/api");
  return {
    ...actual,
    adminFetch: (...args: unknown[]) => adminFetch(...args),
  };
});
/*
  The GUARD ITSELF RUNS. `readSessionToken` is stubbed underneath it rather than
  `requireAdminSession` being replaced, so removing the guard line from the
  action fails the last test here instead of passing silently.
*/
vi.mock("@/lib/server/session", () => ({
  readSessionToken: (...args: unknown[]) => readSessionToken(...args),
}));
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePath(...args),
}));

const { reverseStorySubmission } = await import("./reverse-submission");

beforeEach(() => {
  adminFetch.mockReset().mockResolvedValue({ submission_id: "sub-1" });
  readSessionToken.mockReset().mockResolvedValue("staff-token");
  revalidatePath.mockReset();
});

describe("reverseStorySubmission", () => {
  it("asks the admin surface to remove it, and refreshes both lists", async () => {
    const result = await reverseStorySubmission("sub-1", "admin");

    expect(result.status).toBe("success");
    expect(adminFetch.mock.calls[0][0]).toBe(
      "/admin/story-submissions/sub-1/reverse",
    );
    expect(adminFetch.mock.calls[0][1]).toMatchObject({ method: "POST" });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/story-management");
    // The reversal shows up in Visitor History beside the credit it answers.
    expect(revalidatePath).toHaveBeenCalledWith("/admin/ledger");
  });

  it("uses the super-admin surface when that is the console", async () => {
    await reverseStorySubmission("sub-1", "super-admin");

    expect(adminFetch.mock.calls[0][0]).toBe(
      "/super-admin/story-submissions/sub-1/reverse",
    );
    expect(revalidatePath).toHaveBeenCalledWith(
      "/super-admin/story-management",
    );
  });

  // A second press is the API's decision (the unique index), and its sentence
  // says the first one worked — which is what stops an admin pressing again.
  it("repeats the API's refusal when it has already been removed", async () => {
    adminFetch.mockRejectedValue(
      new actualLibServerApi.ApiError(
        409,
        409021,
        "That submission has already been removed. Its points were deducted then.",
      ),
    );

    const result = await reverseStorySubmission("sub-1", "admin");

    expect(result.status).toBe("error");
    expect(result.message).toBe(
      "That submission has already been removed. Its points were deducted then.",
    );
  });

  it("refuses without a staff session, before asking the API", async () => {
    readSessionToken.mockResolvedValue(null);

    const result = await reverseStorySubmission("sub-1", "admin");

    expect(result.status).toBe("error");
    expect(adminFetch).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
