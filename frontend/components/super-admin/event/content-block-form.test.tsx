import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EventContentManager } from "@/components/super-admin/event/content-block-form";
import type { ActivityBlock } from "@/types/event/content-block";

// The block writes are server actions now (frontend-architecture-refactor FR-014a). Mocked here so
// these tests assert what this component SENDS; what the action does with it —
// mapping an unchosen icon to null rather than "" — is its own test's business.
const createContentBlock = vi.hoisted(() =>
  vi.fn<
    typeof import("@/services/event/save-content-block").createContentBlock
  >(async () => ({ status: "success" as const })),
);

vi.mock("@/services/event/save-content-block", () => ({
  createContentBlock,
  updateContentBlock: vi.fn(async () => ({ status: "success" as const })),
  deleteContentBlock: vi.fn(async () => ({ status: "success" as const })),
}));

vi.mock("@/services/event/save-terms", () => ({
  saveEventTerms: vi.fn(async () => ({ status: "success" as const })),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  // The card reads its workspace from the ADDRESS now (spec 030 FR-029), so the
  // address is what a test sets. Every hook the tree reaches for is exported:
  // `mock.module` replaces the module wholesale, and an omission is a module
  // that will not load rather than a value that is undefined.
  usePathname: () => "/super-admin/events/e-1",
  useParams: () => ({ id: "e-1" }),
}));

// The T&C editor drags in tiptap and is exercised by its own test file; the
// icon picker is virtualized and lazy-loaded and is stubbed per spec 009 R7.
vi.mock("@/components/super-admin/event/rich-text-editor", () => ({
  RichTextEditor: () => <div data-testid="rich-text-editor" />,
}));

vi.mock("@/components/icons/icon-picker", () => ({
  IconPicker: ({
    onValueChange,
    children,
  }: {
    onValueChange?: (icon: string) => void;
    children?: React.ReactNode;
  }) => (
    <div>
      {children}
      <button type="button" onClick={() => onValueChange?.("anchor")}>
        pick-anchor
      </button>
    </div>
  ),
}));

const EVENT_ID = "55555555-5555-4555-8555-555555555555";

function renderManager(activities: ActivityBlock[] = []) {
  return render(
    <EventContentManager
      eventId={EVENT_ID}
      content={{
        terms: "<p>rules</p>",
        activities,
        guestStars: [],
        guidelines: [],
        socialLinks: [],
        socialPlatforms: [],
      }}
    />,
  );
}

describe("EventContentManager icon submission", () => {
  it("submits an empty icon when none is chosen", async () => {
    const user = userEvent.setup();
    renderManager();

    const form = await screen.findByRole("form", { name: /add activity/i });
    await user.type(within(form).getByLabelText(/title/i), "Harbor Tour");
    await user.type(
      within(form).getByLabelText(/description/i),
      "By the docks.",
    );

    // Dispatched directly: clicking a submit button does not reach React's
    // onSubmit under happy-dom, though it does in a real browser.
    fireEvent.submit(form);

    await waitFor(() => expect(createContentBlock).toHaveBeenCalled());
    expect(createContentBlock).toHaveBeenCalledWith(EVENT_ID, "super-admin", {
      kind: "activities",
      title: "Harbor Tour",
      description: "By the docks.",
      icon: "",
      position: 1,
    });
  });

  it("submits the picked catalog key verbatim", async () => {
    const user = userEvent.setup();
    renderManager();

    const form = await screen.findByRole("form", { name: /add activity/i });
    await user.type(within(form).getByLabelText(/title/i), "Harbor Tour");
    await user.type(
      within(form).getByLabelText(/description/i),
      "By the docks.",
    );

    await user.click(within(form).getByRole("button", { name: "Icon: none" }));
    await user.click(await within(form).findByText("pick-anchor"));

    fireEvent.submit(form);

    await waitFor(() => expect(createContentBlock).toHaveBeenCalled());
    expect(createContentBlock).toHaveBeenCalledWith(
      EVENT_ID,
      "super-admin",
      expect.objectContaining({ icon: "anchor" }),
    );
  });

  // US3 (FR-009): the admin list shows the real glyph, not the raw key text.
  it("renders stored icons in the block list as glyphs, not key suffixes", async () => {
    renderManager([
      {
        id: "77777777-7777-4777-8777-777777777777",
        title: "Live Music",
        description: "Main stage.",
        icon: "music",
        position: 1,
      },
      {
        id: "88888888-8888-4888-8888-888888888888",
        title: "Quiet Zone",
        description: "No performances.",
        icon: null,
        position: 2,
      },
    ]);

    const withIcon = (await screen.findByText("Live Music")).closest("li")!;
    // DynamicIcon resolves its per-icon chunk asynchronously.
    await waitFor(() =>
      expect(withIcon.querySelector("svg")).toBeInTheDocument(),
    );
    expect(withIcon.textContent).not.toContain("(music)");

    const withoutIcon = screen.getByText("Quiet Zone").closest("li")!;
    expect(withoutIcon.querySelector("svg")).not.toBeInTheDocument();
  });
});
