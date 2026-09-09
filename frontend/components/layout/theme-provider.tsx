"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import { type ReactNode } from "react";

/**
 * Light/dark for STAFF surfaces. The guest journey is not wrapped in this.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * DARK IS THE DEFAULT, AND `enableSystem` IS OFF ON PURPOSE.
 *
 * Every operator screen was designed dark and the acceptance suite asserts that
 * ground colour. Following the OS would make the shipped appearance depend on
 * the machine it is opened on — a booth tablet in light mode would show a
 * palette nobody drew, and the same run would pass or fail on a CI image's
 * settings. The switch offers light as a CHOICE; nothing chooses it for you.
 *
 * `attribute="class"` because the design system's dark palette is `.dark` and
 * the Tailwind variant is `@custom-variant dark (&:is(.dark *))`. A `data-*`
 * attribute here would set something no rule reads.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `disableTransitionOnChange` so switching does not animate every colour on the
 * page at once, which reads as a rendering fault rather than as a setting.
 */
export function ThemeProvider({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="dark"
      enableSystem={false}
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  );
}
