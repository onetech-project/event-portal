import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

import { SocialLinksCard } from "@/components/super-admin/event/social-links-card";
import { Toaster } from "@/components/ui/sonner";
import type { EventSocialLink, SocialPlatform } from "@/types/event/event";

// The link writes are server actions now (frontend-architecture-refactor FR-014a). Mocked here so
// these tests assert what this card SENDS and how it words a refusal; what the
// action does with the payload is its own test's business.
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

// The card reads its workspace from the ADDRESS now (spec 030 FR-029), so the
// address is what a test sets. Mutable, because one case below is specifically
// about the OTHER workspace.
//
// Every hook the tree reaches for is exported: `mock.module` replaces the module
// wholesale, and an omission is a module that will not load rather than a value
// that is undefined.
const routeState = vi.hoisted(() => ({
  pathname: "/super-admin/events/e-1",
  params: { id: "e-1" } as Record<string, string>,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => routeState.pathname,
  useParams: () => routeState.params,
}));

const EVENT_ID = "11111111-1111-1111-1111-111111111111";

/**
 * ACTIVE platforms only, because that is what the card is handed: the server
 * component filters the retired ones out once (spec 024 FR-005), so a retired
 * entry can no longer reach this component at all.
 */
const PLATFORMS: SocialPlatform[] = [
  { id: 1, name: "WhatsApp", icon: "brand:whatsapp", is_active: true },
  { id: 2, name: "Instagram", icon: "brand:instagram", is_active: true },
  { id: 9, name: "Other", icon: "lucide:link-2", is_active: true },
];

const EXISTING: EventSocialLink[] = [
  {
    id: "aaaa",
    platform_id: 2,
    platform_name: "Instagram",
    icon: "brand:instagram",
    url: "https://instagram.com/existing",
    username: "",
    leaderboard: false,
  },
];

/**
 * Renders the card at an address.
 *
 * The workspace is no longer a parameter — the card reads it from the address —
 * so `at` is how a case chooses which workspace is saving.
 */
function renderCard(
  links: EventSocialLink[] = [],
  at: "admin" | "super-admin" = "super-admin",
) {
  routeState.pathname =
    at === "admin" ? "/admin/event" : "/super-admin/events/e-1";
  routeState.params = at === "admin" ? {} : { id: "e-1" };
  return render(
    <>
      <SocialLinksCard eventId={EVENT_ID} links={links} platforms={PLATFORMS} />
      <Toaster />
    </>,
  );
}

/**
 * Drives the shared Select the way an admin does: open the trigger, click the
 * option. It is NOT a native <select>, so `selectOptions` does not apply.
 */
async function choosePlatform(name: string) {
  await userEvent.click(
    await screen.findByRole("combobox", { name: "Platform" }),
  );
  await userEvent.click(await screen.findByRole("option", { name }));
}

beforeEach(() => {
  // Sonner's queue is module-global and outlives `cleanup`.
  toast.dismiss();
  createContentBlock.mockClear();
  createContentBlock.mockResolvedValue({ status: "success" });
});

describe("SocialLinksCard", () => {
  it("offers every platform it is given", async () => {
    renderCard();

    await userEvent.click(
      await screen.findByRole("combobox", { name: "Platform" }),
    );

    for (const name of ["WhatsApp", "Instagram", "Other"]) {
      expect(await screen.findByRole("option", { name })).toBeInTheDocument();
    }
  });

  // FR-016a / SC-008a. THE REGRESSION THIS TEST EXISTS FOR: the value bound to
  // the Select is the platform ID, because that is what the API takes and what
  // the uniqueness rule keys on — and Base UI's Select.Value renders the raw
  // value by default. Without the render function on SelectValue the trigger
  // reads "2" where the admin expects "Instagram", and every other assertion in
  // this file still passes.
  it("shows the platform NAME on the trigger, never the stored id", async () => {
    renderCard();

    const trigger = await screen.findByRole("combobox", { name: "Platform" });
    expect(trigger).toHaveTextContent(/choose a platform/i);

    await choosePlatform("Instagram");

    expect(trigger).toHaveTextContent("Instagram");
    expect(trigger).not.toHaveTextContent("2");
  });

  // FR-016a's icon clause. The mark must be DECORATIVE: it renders, but it must
  // not change what assistive technology announces, or every option's
  // accessible name would drift away from the platform name tests match on.
  it("shows each platform's icon without changing the accessible name", async () => {
    const { container } = renderCard();

    const trigger = await screen.findByRole("combobox", { name: "Platform" });
    await userEvent.click(trigger);

    // The option is still found by its bare platform name...
    const option = await screen.findByRole("option", { name: "Instagram" });
    // ...and it draws a glyph.
    expect(option.querySelector("svg")).toBeInTheDocument();

    await userEvent.click(option);

    expect(trigger).toHaveAccessibleName("Platform");
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  it("sends the platform id and the trimmed URL", async () => {
    renderCard();

    await choosePlatform("Instagram");
    await userEvent.type(
      screen.getByLabelText("URL"),
      "  https://instagram.com/new  ",
    );
    await userEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(createContentBlock).toHaveBeenCalledWith(EVENT_ID, "super-admin", {
      kind: "social-media",
      platform_id: 2,
      url: "https://instagram.com/new",
      username: "",
      leaderboard: false,
    });
  });

  // The card is mounted by BOTH workspaces, and the workspace picks the route.
  // Dropping it here sent every event Admin's link to the Super Admin's route,
  // which refused it with 403001. Since spec 030 the ADDRESS is what says which
  // — so this case renders at an Admin's address rather than passing a literal.
  it("tells the action which workspace is saving", async () => {
    renderCard([], "admin");

    await choosePlatform("Instagram");
    await userEvent.type(
      screen.getByLabelText("URL"),
      "https://instagram.com/own",
    );
    await userEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(createContentBlock).toHaveBeenCalledWith(
      EVENT_ID,
      "admin",
      expect.objectContaining({ url: "https://instagram.com/own" }),
    );
  });

  /*
    ───────────────────────────────────────────────────────────────────────────
    THE ACCOUNT THE VISITOR MISSION NAMES (spec 029 FR-080).

    Both accounts on that mission were LITERALS in a component until 2026-09-16
    — "@jive.expo" written into a page on a product sold to more than one event.
    The event's half is chosen HERE, from the accounts an organiser already
    lists; Manjo's comes from the environment and is not editable at all.
    ───────────────────────────────────────────────────────────────────────────
  */
  it("sends the handle and the leaderboard choice", async () => {
    renderCard();

    await choosePlatform("Instagram");
    await userEvent.type(
      screen.getByLabelText("URL"),
      "https://instagram.com/manjo",
    );
    await userEvent.type(screen.getByLabelText("Username"), "  manjo.expo  ");
    await userEvent.click(
      screen.getByRole("switch", { name: /use for the leaderboard/i }),
    );
    await userEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(createContentBlock).toHaveBeenCalledWith(EVENT_ID, "super-admin", {
      kind: "social-media",
      platform_id: 2,
      url: "https://instagram.com/manjo",
      username: "manjo.expo",
      leaderboard: true,
    });
  });

  it("cannot choose an account it has no username for", async () => {
    // The flag exists to NAME an account. Ticked without one, the mission would
    // print "our Instagram" while this screen showed the choice as made — so
    // the API refuses it and the control never offers it.
    renderCard();

    await choosePlatform("Instagram");
    await userEvent.type(
      screen.getByLabelText("URL"),
      "https://instagram.com/manjo",
    );

    /*
      ASSERTED AS BEHAVIOUR, not as an attribute. Base UI's switch stays
      focusable while disabled — deliberately, so a reader can reach it and be
      told why — so it carries `data-disabled` and not the native `disabled`.
      What matters is that pressing it cannot turn it on.
    */
    const choice = screen.getByRole("switch", {
      name: /use for the leaderboard/i,
    });
    expect(screen.getByText(/username first/i)).toBeInTheDocument();
    await userEvent.click(choice);
    expect(choice).toHaveAttribute("aria-checked", "false");

    await userEvent.type(screen.getByLabelText("Username"), "manjo.expo");
    await userEvent.click(choice);
    expect(choice).toHaveAttribute("aria-checked", "true");
  });

  it("marks the chosen account in the list, and shows a handle over a URL", async () => {
    renderCard([
      {
        id: "bbbb",
        platform_id: 2,
        platform_name: "Instagram",
        icon: "brand:instagram",
        url: "https://instagram.com/manjo",
        username: "manjo.expo",
        leaderboard: true,
      },
    ]);

    expect(screen.getByText("Leaderboard")).toBeInTheDocument();
    expect(screen.getByText("@manjo.expo")).toBeInTheDocument();
  });

  // FR-014's refusal has to reach the admin as something they can act on. The
  // card branches on the NUMERIC sub-code, not on message text, so this also
  // pins that 409008 is what the API actually sends.
  it("surfaces the duplicate-platform conflict in words the admin can act on", async () => {
    createContentBlock.mockResolvedValue({
      status: "error",
      code: 409008,
      message: "Something went wrong. Please try again.",
    });
    renderCard();

    await choosePlatform("Instagram");
    await userEvent.type(
      screen.getByLabelText("URL"),
      "https://instagram.com/dupe",
    );
    await userEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(
      await screen.findByText(/already has a link for that platform/i),
    ).toBeInTheDocument();
  });

  // Spec 026 FR-019b. The leaderboard-place refusal has its own number now; it
  // borrowed 409008 before, which this card words as a duplicate platform — the
  // wrong reason, on exactly the screen that ticked the leaderboard switch.
  it("repeats the leaderboard-place refusal rather than calling it a duplicate platform", async () => {
    createContentBlock.mockResolvedValue({
      status: "error",
      code: 409023,
      message:
        "Another account is already the one the leaderboard uses. Turn that one off first.",
    });
    renderCard();

    await choosePlatform("Instagram");
    await userEvent.type(
      screen.getByLabelText("URL"),
      "https://instagram.com/second",
    );
    await userEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(
      await screen.findByText(/already the one the leaderboard uses/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/already has a link for that platform/i),
    ).not.toBeInTheDocument();
  });

  it("surfaces a malformed-URL refusal", async () => {
    createContentBlock.mockResolvedValue({
      status: "error",
      code: 400005,
      message: "Something went wrong. Please try again.",
    });
    renderCard();

    await choosePlatform("Instagram");
    await userEvent.type(screen.getByLabelText("URL"), "not-a-url");
    await userEvent.click(screen.getByRole("button", { name: /add link/i }));

    expect(await screen.findByText(/full web address/i)).toBeInTheDocument();
  });

  // The host warning is a paste-error catcher, NOT validation: it must never
  // block the save, because the API deliberately accepts a mismatch.
  it("warns about a mismatched host without blocking the save", async () => {
    renderCard();

    await choosePlatform("Instagram");
    await userEvent.type(
      screen.getByLabelText("URL"),
      "https://youtube.com/@someone",
    );

    expect(
      await screen.findByText(/not a usual Instagram host/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /add link/i })).toBeEnabled();
  });

  it("shows the event's existing links", async () => {
    renderCard(EXISTING);

    // The URL is the unique marker: "Instagram" also appears as an <option> in
    // the platform select, so a bare text query would match two nodes.
    expect(
      await screen.findByText("https://instagram.com/existing"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Edit Instagram" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Remove Instagram" }),
    ).toBeInTheDocument();
  });
});
