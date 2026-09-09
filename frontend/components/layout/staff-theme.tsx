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
 */
export function StaffTheme({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <ThemeProvider>
      <div className="staff-theme min-h-dvh bg-background">
        {children}
        <Toaster position="top-center" richColors closeButton />
      </div>
    </ThemeProvider>
  );
}
