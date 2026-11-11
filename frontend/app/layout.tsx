import type { Metadata } from "next";
import {
  Geist_Mono,
  Inter,
  Open_Sans,
  Outfit,
  Overlock,
  Source_Sans_3,
} from "next/font/google";
import "./globals.css";
import { QueryProviders } from "../providers/query-providers";

// The three families the Manjo designs use across the guest journey and the
// staff console: Inter for headings and chrome, Source Sans 3 for ticket-card
// copy, Open Sans for prices. The visitor leaderboard adds two of its own below.
const inter = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

const sourceSans = Source_Sans_3({
  variable: "--font-ticket",
  subsets: ["latin"],
});

const openSans = Open_Sans({
  variable: "--font-price",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/*
  The visitor leaderboard's two faces (spec 029 FR-078).

  DECLARED HERE, WHERE EVERY OTHER FACE IS, AND SELF-HOSTED. `next/font/google`
  downloads them at BUILD time and serves them from this origin, so a phone on a
  venue's patchy signal is not waiting on fonts.googleapis.com to read the
  board — and no visitor's request for a page is disclosed to a third party.
  Declaring them in the leaderboard's own layout is not possible for the same
  reason: a font must be loaded once, from a module that is not re-evaluated per
  request.

  They cost nothing on the screens that do not use them: the variables are
  defined on <html>, and only `body:has(.leaderboard-theme)` points
  `--font-sans` at Outfit. Nothing outside that group changes.
*/
const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
});

// Overlock is NOT a variable font, so the weights it is used at are named:
// 700 for anything bold, 900 for the "Welcome to Millions Vault" title itself.
const overlock = Overlock({
  variable: "--font-overlock",
  weight: ["700", "900"],
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Event Ticketing",
  description:
    "Browse events, buy tickets as a guest, and receive them by email.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${sourceSans.variable} ${openSans.variable} ${geistMono.variable} ${outfit.variable} ${overlock.variable} h-full antialiased`}
    >
      {/* No <head> of its own, and that is load-bearing rather than tidy.
          This file is the ROOT LAYOUT: a request-time API called here — or by
          anything it renders — opts EVERY route in the application out of
          prerendering, and no page below can opt back in (FR-023a). It used to
          render `RuntimeConfigScript`, which calls `connection()`, and all 38
          routes reported `ƒ` for months as a result. `contract/
          no-request-time-api-in-root-layout` now refuses that (FR-023b). */}
      <body
        className="flex min-h-full flex-col bg-background text-foreground"
        suppressHydrationWarning
      >
        <QueryProviders>{children}</QueryProviders>
      </body>
    </html>
  );
}
