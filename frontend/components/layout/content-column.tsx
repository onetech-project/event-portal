"use client";

import { type CSSProperties, type ReactNode } from "react";

import { useSidebar } from "@/components/ui/sidebar";

/**
 * The content area beside the sidebar, publishing `--content-inset-left`.
 *
 * A `fixed` element here resolves against the VIEWPORT, so anything pinned to
 * the bottom sits under the sidebar unless told where content begins — and it
 * cannot work that out itself: `--sidebar-width` is on the wrapper while
 * `data-collapsible` is on the SIDEBAR, not an ancestor, so no `group-data-*`
 * selector down here knows which width applies. The shell does, so it says so.
 *
 * Separate only because `useSidebar()` cannot be called by whatever renders
 * `SidebarProvider`. Not exported.
 */
export function ContentColumn({ children }: Readonly<{ children: ReactNode }>) {
  const { state, isMobile } = useSidebar();

  // Mobile: the sidebar is an overlay sheet, so the inset is zero.
  const insetLeft = isMobile
    ? "0px"
    : state === "collapsed"
      ? "var(--sidebar-width-icon)"
      : "var(--sidebar-width)";

  return (
    <div
      style={{ "--content-inset-left": insetLeft } as CSSProperties}
      className="relative flex w-full min-w-0 flex-1 flex-col bg-background"
    >
      {children}
    </div>
  );
}
