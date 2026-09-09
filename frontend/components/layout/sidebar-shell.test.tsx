import { cleanup, render, screen, within } from "@testing-library/react";
import { describe, expect, it, mock } from "bun:test";

import { SidebarShell, type ShellLink } from "./sidebar-shell";

// Mutable module-scope pathname, the shape the other chrome tests use.
let pathname = "/super-admin/events";
mock.module("next/navigation", () => ({
  usePathname: () => pathname,
}));

const LINKS: ShellLink[] = [
  { href: "/super-admin", label: "Overview", icon: <span /> },
  { href: "/super-admin/events", label: "Events", icon: <span /> },
  { href: "/super-admin/event-types", label: "Event types", icon: <span /> },
];

function renderShell(at: string, links: readonly ShellLink[] = LINKS) {
  // Cleanup first: Testing Library appends each render to the same container,
  // so a test that renders twice would query BOTH sidebars and see every link
  // duplicated. Auto-cleanup runs between tests, not within one.
  cleanup();
  pathname = at;
  return render(
    <SidebarShell workspace="Super Admin" links={links} signOut={() => {}}>
      <main>page body</main>
    </SidebarShell>,
  );
}

/**
 * The links the sidebar is currently marking as the page you are on.
 *
 * `data-active` is how Base UI surfaces the `active` render state, and it is
 * PRESENT-OR-ABSENT rather than "true"/"false" — matching on the value would
 * find nothing and every assertion below would pass vacuously.
 */
function activeLabels(): string[] {
  return screen
    .getAllByRole("link")
    .filter((el) => el.closest("[data-active]") !== null)
    .map((el) => el.textContent ?? "");
}

describe("SidebarShell", () => {
  it("renders the links it is given and nothing else", () => {
    renderShell("/super-admin/events");

    const links = screen.getAllByRole("link");
    expect(links.map((el) => el.textContent)).toEqual([
      "Overview",
      "Events",
      "Event types",
    ]);
  });

  it("renders the workspace name, and the context line only when given one", () => {
    renderShell("/super-admin");
    expect(screen.getByText("Super Admin")).toBeInTheDocument();
    expect(screen.queryByText("Jive Festival 2026")).not.toBeInTheDocument();

    cleanup();
    pathname = "/super-admin";
    render(
      <SidebarShell
        workspace="Ring Toss"
        context="Jive Festival 2026"
        links={LINKS}
        signOut={() => {}}
      >
        <main>page body</main>
      </SidebarShell>,
    );
    expect(screen.getByText("Ring Toss")).toBeInTheDocument();
    expect(screen.getByText("Jive Festival 2026")).toBeInTheDocument();
  });

  it("renders whatever page it is wrapping", () => {
    renderShell("/super-admin/events");
    expect(screen.getByText("page body")).toBeInTheDocument();
  });

  it("marks the current section active", () => {
    renderShell("/super-admin/events");
    expect(activeLabels()).toEqual(["Events"]);
  });

  it("paints the active row in the BRAND colour, not the sidebar's grey", () => {
    /*
      THE BUG THIS EXISTS FOR, and why asserting the class is not pedantry.

      The active row is meant to be the event's colour on a wash of itself
      (FR-148, design node 1109-7764). It rendered GREY: this file styled it
      with `data-[active=true]:bg-primary/10` while the vendored
      `sidebarMenuButtonVariants` uses `data-active:bg-sidebar-accent`. Those
      compile to different selectors — `[data-active="true"]` against
      `[data-active]` — so `tailwind-merge` could not tell they were the same
      utility, both survived with equal specificity, and CSS source order
      handed it to the vendored grey.

      Nothing else could have caught it. It typechecks, it lints, the element
      IS active, and every existing test above passes — the row is simply the
      wrong colour, which only a human looking at it, or this assertion, can
      see. So the assertion is on the merged class list: the brand wash must
      survive and the sidebar's accent must not.
    */
    renderShell("/super-admin/events");

    const active = screen.getByRole("link", { name: "Events" });
    const classes = active.className;

    expect(classes).toContain("data-active:bg-primary/10");
    expect(classes).toContain("data-active:text-primary");
    // The loser of the merge. If this reappears, the two syntaxes have diverged
    // again and the row is grey.
    expect(classes).not.toContain("data-active:bg-sidebar-accent");
    // And the syntax that caused it must not come back.
    expect(classes).not.toContain("data-[active=true]");
  });

  it("brands the HOVER state too, and keeps it weaker than active", () => {
    /*
      The second defect from the same root as the one above: the vendored
      `sidebarMenuButtonVariants` styles `hover:bg-sidebar-accent`, a neutral
      grey, and this file styled ONLY the active state — so hover had nothing
      overriding it. Overriding a vendored component means overriding every
      state it styles, not just the designed one (FR-166).

      `not-data-active:` is asserted specifically. Without it the hover rule and
      the active rule are different modifiers `tailwind-merge` cannot reconcile,
      and stylesheet order — not this file — would decide whether the current
      row DIMS when the pointer crosses it.
    */
    renderShell("/super-admin/events");

    const classes = screen.getByRole("link", { name: "Events" }).className;

    expect(classes).toContain("hover:bg-primary/5");
    expect(classes).toContain("hover:text-foreground");

    // The vendored grey must be GONE, not merely outranked. A first attempt
    // used `not-data-active:hover:` and `tailwind-merge` kept both classes,
    // leaving the outcome to `:not()` specificity — which resolves correctly
    // but is the same "the cascade happens to favour us" shape as the bug this
    // file already guards. A plain `hover:` shares the variant chain, so the
    // merge drops the grey.
    // Tokenised, not a substring match: `data-open:hover:bg-sidebar-accent`
    // legitimately remains — that is the submenu-open state, a different
    // variant chain and not the hover being fixed here. A `toContain` check
    // matches inside it and reports a failure that is not one.
    expect(classes.split(/\s+/)).not.toContain("hover:bg-sidebar-accent");

    // And the CURRENT row keeps its full fill while hovered: two conditions
    // beat one, so it does not dim to the hover wash as the pointer crosses.
    expect(classes).toContain("data-active:hover:bg-primary/10");
  });

  it("keeps a section active on its child pages", () => {
    // A detail page still belongs to the section that led there.
    renderShell("/super-admin/events/6f1b0c9e-0000-4000-8000-000000000001");
    expect(activeLabels()).toEqual(["Events"]);
  });

  it("does NOT light up a section whose href is a string prefix of the path", () => {
    // The bug a bare startsWith would have: at /super-admin/event-types, the
    // "/super-admin/events" link must stay dark. Matching has to stop at a
    // segment boundary, and these two labels are chosen to collide if it does
    // not.
    renderShell("/super-admin/event-types");
    expect(activeLabels()).toEqual(["Event types"]);
  });

  it("marks a workspace root active only on the root itself", () => {
    // "/super-admin" is a prefix of every other link here, so without the
    // exact-match arm the Overview entry would be permanently active.
    renderShell("/super-admin");
    expect(activeLabels()).toEqual(["Overview"]);

    renderShell("/super-admin/events");
    expect(activeLabels()).toEqual(["Events"]);
  });

  it("signs out through a form, not a click handler", () => {
    // A POST is what the framework's server-action origin check covers. A
    // button with an onClick would not be, and a forged cross-origin sign-out
    // would then work.
    renderShell("/super-admin/events");

    const button = screen.getByRole("button", { name: /sign out/i });
    const form = button.closest("form");
    expect(form).not.toBeNull();
    expect(within(form!).getByRole("button", { name: /sign out/i })).toBe(
      button,
    );
  });

  it("exposes its links inside a navigation landmark", () => {
    // The shadcn sidebar renders only divs. Without an explicit <nav> the
    // console has no navigation landmark at all, and a screen reader user loses
    // the jump-to-navigation affordance the previous horizontal nav gave them.
    renderShell("/super-admin/events");

    const nav = screen.getByRole("navigation");
    expect(within(nav).getAllByRole("link")).toHaveLength(LINKS.length);
  });

  it("renders NO main landmark of its own", () => {
    // The page inside owns `<main>`. shadcn's SidebarInset hardcodes a second
    // one, which is invalid markup and which broke a `getByRole("main")` in the
    // acceptance suite. The shell must leave that landmark to the page.
    const { container } = renderShell("/super-admin/events");

    // Exactly the one the test's own children supply, and no other.
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(screen.getByRole("main")).toHaveTextContent("page body");
  });

  it("renders no links at all when given none", () => {
    // A Gate Keeper holds one permission and has no console yet. An empty
    // sidebar is a real state, not a fixture that cannot happen.
    renderShell("/gate-keeper", []);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getByText("page body")).toBeInTheDocument();
  });
});
