import { type ReactNode } from "react";

import { brandStyleSheet } from "@/lib/event/brand";
import { readBrandColor } from "@/lib/server/session";

/**
 * Wraps a workspace in its event's brand colour (FR-056).
 *
 * ## Why a `<style>` element and not a wrapper's inline style
 *
 * Base UI portals its overlays out of the tree — dialogs, popovers, tooltips,
 * selects and the sidebar's mobile sheet all append to `<body>`. A wrapper's
 * custom properties never reach them, so every confirmation dialog would render
 * unbranded over a branded page. `brandStyleSheet` therefore declares on `body`,
 * and this renders the rule it produces.
 *
 * ## The unbranded case is not a special case
 *
 * `brandStyleSheet` returns `""` for no colour, for an invalid one, and for a
 * Super Admin who acts on no single event. Empty means no element, which means
 * the design system's own palette. One path, not two — which is also why this
 * component is safe to wrap anything in.
 */
export async function BrandedWorkspace({ children }: { children: ReactNode }) {
  const css = brandStyleSheet(await readBrandColor());

  return (
    <>
      {/*
        The value is validated to `#RRGGBB(AA)` before it reaches here, which is
        what makes this interpolation safe: anything containing a brace or a
        semicolon produced `""` instead.
      */}
      {css ? <style>{css}</style> : null}
      {children}
    </>
  );
}
