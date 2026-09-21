import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const sidebarState = vi.hoisted(() => ({
  sidebar: { state: "expanded", isMobile: false },
}));

/*
 * The real module, with ONLY `useSidebar` overridden.
 *
 * `mock.module` replaces a module for the whole test PROCESS, and Bun shares one
 * across files — so a mock exporting just the hook would strip `Sidebar`,
 * `SidebarProvider` and the rest from every neighbour that imports them. That
 * surfaces as "Export named 'SidebarProvider' not found" in an unrelated file,
 * which no `(fail)` grep leads back to here. Spreading the real module keeps the
 * other exports intact.
 */
vi.mock("@/components/ui/sidebar", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/ui/sidebar")
  >("@/components/ui/sidebar");
  return {
    ...actual,
    useSidebar: () => sidebarState.sidebar,
  };
});

const { ContentColumn } = await import("./content-column");

afterEach(cleanup);

/**
 * `--content-inset-left` is the shell's answer to "where does the content area
 * begin", and a `fixed` element pinned to the bottom of a staff screen reads it
 * so it does not sit under the sidebar.
 *
 * All three states are asserted because the COLLAPSED one is the whole reason
 * this exists: a fixed offset of the expanded width is correct right up until
 * the rail collapses, and then it is silently wrong by 13rem.
 */
describe("ContentColumn", () => {
  const insetOf = () =>
    screen
      .getByTestId("content")
      .parentElement?.style.getPropertyValue("--content-inset-left");

  const renderColumn = () =>
    render(
      <ContentColumn>
        <div data-testid="content" />
      </ContentColumn>,
    );

  it("publishes the full sidebar width while expanded", () => {
    sidebarState.sidebar = { state: "expanded", isMobile: false };
    renderColumn();

    expect(insetOf()).toBe("var(--sidebar-width)");
  });

  it("publishes the RAIL's width once collapsed", () => {
    sidebarState.sidebar = { state: "collapsed", isMobile: false };
    renderColumn();

    expect(insetOf()).toBe("var(--sidebar-width-icon)");
  });

  it("publishes zero on mobile, where the sidebar is an overlay", () => {
    // Not a column at all there, so the content starts at the viewport edge.
    sidebarState.sidebar = { state: "expanded", isMobile: true };
    renderColumn();

    expect(insetOf()).toBe("0px");
  });

  it("renders what it is given", () => {
    sidebarState.sidebar = { state: "expanded", isMobile: false };
    render(
      <ContentColumn>
        <p>page</p>
      </ContentColumn>,
    );

    expect(screen.getByText("page")).toBeInTheDocument();
  });
});
