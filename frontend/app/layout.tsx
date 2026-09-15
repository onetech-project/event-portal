import type { Metadata } from "next";
import { Geist_Mono, Inter, Open_Sans, Source_Sans_3 } from "next/font/google";
import "./globals.css";
import { QueryProviders } from "../providers/query-providers";

// The three families the JIVE designs use: Inter for headings and chrome,
// Source Sans 3 for ticket-card copy, Open Sans for  prices.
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
      className={`${inter.variable} ${sourceSans.variable} ${openSans.variable} ${geistMono.variable} h-full antialiased`}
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
