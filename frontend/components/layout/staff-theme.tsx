import { type ReactNode } from "react";

import { ThemeProvider } from "@/components/layout/theme-provider";
import { Toaster } from "@/components/ui/sonner";

/**
 * Marks a staff surface: the dark operator palette, and where errors surface.
 *
 * ## The theme
 *
 * The marker class is the whole mechanism — `app/globals.css` declares the
 * tokens on `body:has(.staff-theme)`, so putting this anywhere inside a
 * workspace themes the page AND every overlay portalled out of it. A wrapper
 * that declared the tokens on itself would leave dialogs in the light palette.
 *
 * ## The theme
 *
 * `ThemeProvider` is mounted HERE rather than in the root layout, so the guest
 * journey — which has its own designs and its own acceptance coverage — is not
 * wrapped in a switch it does not offer. Dark is the default; light is a choice
 * the operator can make from the header.
 *
 * ## The toasts
 *
 * Mounted HERE rather than in the root layout, so the guest journey — which has
 * its own designs and its own acceptance coverage — gains nothing it did not
 * ask for.
 *
 * `top-center` because an operator holds a phone one-handed with the visitor
 * watching: a message in the bottom corner sits under the thumb and behind the
 * submit button. It is also where a refusal has to be, since the thing it
 * refers to is usually the control at the bottom of the screen.
 *
 * The Toaster portals to `<body>`, and the tokens above are declared on `body`
 * too, so a toast wears the operator palette rather than the default light one.
 * That is not luck: it is the same reason the tokens are not on this element.
 *
 * It is mounted BEFORE `children`, and that order is load-bearing. Sonner's
 * Toaster subscribes to the toast queue in an effect and replays nothing —
 * `Observer.publish` walks the subscribers that exist at that instant — and
 * React runs effects child-first. With the Toaster last, anything a screen
 * toasts from its OWN mount effect is published to an empty subscriber list and
 * lost. `ScanWorkspace` does exactly that with its bounce-back notice
 * (`?refused=`), so a HARD load onto a refusal URL said nothing; a soft
 * navigation within an already-mounted layout was unaffected, which is what made
 * it look intermittent. Measured 2026-09-24. Portalled either way, so nothing
 * about the painted result changes.
 */
export function StaffTheme({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <ThemeProvider>
      <div className="staff-theme min-h-dvh bg-background">
        {/* BEFORE children: see the note above. */}
        <Toaster position="top-center" richColors closeButton />
        {children}
      </div>
    </ThemeProvider>
  );
}
