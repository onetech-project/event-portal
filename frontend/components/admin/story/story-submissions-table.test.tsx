import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import type { Page } from "@/types/common/paging";
import type { StorySubmissionRow } from "@/types/points/visitor";

const reverseStorySubmission = vi.hoisted(() => vi.fn());
const copy = vi.hoisted(() => vi.fn());

// Which console the table is shown in now comes from the ADDRESS (spec 030),
// so the pathname is what a test sets to choose one.
let pathname = "/admin/story-management";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => pathname,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/services/points/story/reverse-submission", () => ({
  reverseStorySubmission: (...args: unknown[]) =>
    reverseStorySubmission(...args),
}));
vi.mock("@/hooks/useCopyToClipboard", () => ({
  useCopyToClipboard: () => ({ copied: false, copy, reset: vi.fn() }),
}));

const { StorySubmissionsTable } = await import("./story-submissions-table");

function row(overrides: Partial<StorySubmissionRow> = {}): StorySubmissionRow {
  return {
    id: "sub-1",
    submitted_at: "2026-09-18T10:12:41Z",
    visitor_name: "Ahmad Razif",
    username: "Manjoster_23",
    email: "ahmad@example.com",
    story_link: "https://instagram.com/stories/manjo.expo/1",
    points_awarded: "100",
    proofs: ["follow_event", "follow_platform", "story"],
    ...overrides,
  };
}

function page(rows: StorySubmissionRow[]): Page<StorySubmissionRow> {
  return { items: rows, page: 1, limit: 8, total: rows.length, total_pages: 1 };
}

/*
  The Super Admin's header carries the EVENT FILTER, whose picker fetches its
  options through TanStack Query — so that rendering needs the provider the
  application wraps every console in.
*/
function show(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{ui}</QueryClientProvider>,
  );
}

beforeEach(() => {
  reverseStorySubmission.mockReset().mockResolvedValue({ status: "success" });
  copy.mockReset().mockResolvedValue(true);
  toast.dismiss(); // Sonner's queue is module-global and outlives cleanup
});

afterEach(cleanup);

describe("StorySubmissionsTable", () => {
  it("names the visitor, what the claim was worth, and how many proofs", () => {
    render(<StorySubmissionsTable submissions={page([row()])} query="" />);

    expect(screen.getByText("Manjoster_23")).toBeInTheDocument();
    expect(screen.getByText("ahmad@example.com")).toBeInTheDocument();
    expect(screen.getByText("+100")).toBeInTheDocument();
    // ONE button for the set, not one per proof (clarified 2026-09-16): all
    // three opened the same dialog, so two of them did nothing the first did
    // not. It names the visitor, because several rows share a page.
    expect(
      screen.getByRole("button", { name: /View the proofs from Manjoster_23/ }),
    ).toBeInTheDocument();
  });

  it("shows only the columns the design draws (node 1244-5376)", () => {
    /*
      The submission's TIME went — the list is already newest-first, so the
      column restated the order it is sorted by — and the visitor's real NAME,
      which repeats what the handle identifies. Search still reaches both
      (FR-174): what a column shows and what a query matches are different
      questions.
    */
    render(<StorySubmissionsTable submissions={page([row()])} query="" />);

    const headers = screen
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent?.trim());
    expect(headers).toEqual([
      "Username",
      "Email",
      "Proofs",
      "Link Story",
      "Points",
      "",
    ]);
    expect(screen.queryByText("Ahmad Razif")).toBeNull();
  });

  // FR-045: a visitor may claim without pasting a link, and the column must
  // say so rather than showing an empty cell that reads as missing data.
  it("says when a claim carried no link", () => {
    render(
      <StorySubmissionsTable
        submissions={page([row({ story_link: null })])}
        query=""
      />,
    );

    expect(screen.getByText("—")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Copy the story link" }),
    ).toBeNull();
  });

  it("copies the story link", async () => {
    render(<StorySubmissionsTable submissions={page([row()])} query="" />);

    fireEvent.click(
      screen.getByRole("button", { name: "Copy the story link" }),
    );

    await waitFor(() =>
      expect(copy).toHaveBeenCalledWith(
        "https://instagram.com/stories/manjo.expo/1",
      ),
    );
  });

  /*
    The exact confirmation copy (contracts/frontend.md §7). It says "Delete" and
    what happens is a REVERSAL — the points come back off and both entries stay
    in the ledger.
  */
  it("asks before removing, naming the points and the visitor", async () => {
    render(<StorySubmissionsTable submissions={page([row()])} query="" />);

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete the submission from Manjoster_23",
      }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete Point?")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "This will deduct 100 points from Manjoster_23 total score and cannot be undone.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(reverseStorySubmission).toHaveBeenCalledWith("sub-1", "admin"),
    );
  });

  it("removes through the console it is shown in", async () => {
    pathname = "/super-admin/story-management";
    show(
      <StorySubmissionsTable
        submissions={page([row()])}
        query=""
        showEventFilter
      />,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete the submission from Manjoster_23",
      }),
    );
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );

    await waitFor(() =>
      expect(reverseStorySubmission).toHaveBeenCalledWith(
        "sub-1",
        "super-admin",
      ),
    );
  });

  it("toasts the API's refusal when the removal is refused (FR-016b, amended 2026-09-24)", async () => {
    reverseStorySubmission.mockResolvedValue({
      status: "error",
      message:
        "That submission has already been removed. Its points were deducted then.",
    });
    render(
      <>
        <StorySubmissionsTable submissions={page([row()])} query="" />
        <Toaster />
      </>,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete the submission from Manjoster_23",
      }),
    );
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );

    expect(
      await screen.findByText(
        "That submission has already been removed. Its points were deducted then.",
      ),
    ).toBeInTheDocument();
  });

  it("toasts a refusal that carries only a field error (FR-016b, amended 2026-09-24)", async () => {
    // No message, and a name no input here renders. This read the message alone
    // and rendered nothing, so the delete looked like it had not been pressed.
    reverseStorySubmission.mockResolvedValue({
      status: "error",
      fieldErrors: { submission_id: "That submission is not in this event." },
    });
    render(
      <>
        <StorySubmissionsTable submissions={page([row()])} query="" />
        <Toaster />
      </>,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete the submission from Manjoster_23",
      }),
    );
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Delete",
      }),
    );

    expect(
      await screen.findByText("That submission is not in this event."),
    ).toBeInTheDocument();
  });
});
