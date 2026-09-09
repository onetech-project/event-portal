"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

/**
 * `match` decides the active state: the events entry owns the listing at
 * `/events` and every purchase screen beneath it.
 */
const LINKS = [
  {
    href: "/events",
    label: "Events",
    match: (path: string) => path.startsWith("/events"),
  },
];

/**
 * The guest navigation inside SiteHeader — where a visitor can go without an
 * event in hand.
 *
 * Ticket validation used to sit here. It was removed with the public ticket
 * page (FR-140): a visitor cannot validate their own ticket, and the gate
 * keeper does it on their behalf at the gate.
 *
 * Client-side because the active link is read from the pathname; SiteHeader
 * itself stays a server component.
 */
export function SiteNav() {
  const pathname = usePathname();

  /**
   * Hidden inside one event's purchase journey, which carries its own chrome —
   * a countdown and a progress rail — and where a second navigation offering to
   * leave is a distraction mid-checkout.
   *
   * Matched on the journey rather than on `/events*` as a whole. The listing
   * moved from `/` to `/events` (FR-026b), and a blanket `startsWith` would now
   * hide the nav on the very page whose tab it is.
   */
  if (/^\/events\/[^/]/.test(pathname)) return null;

  return (
    <nav aria-label="Main" className="flex items-center gap-1">
      {LINKS.map((link) => {
        const active = link.match(pathname);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-lg px-3 py-2 text-base font-bold tracking-[0.4px] transition",
              active
                ? "bg-white/12 text-white"
                : "text-white/70 hover:bg-white/8 hover:text-white",
            )}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
