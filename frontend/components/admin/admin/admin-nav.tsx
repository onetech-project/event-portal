"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Button } from "@/components/ui/button";
import { ADMIN_LOGIN_PATH } from "@/lib/admin/destination";
import { cn } from "@/lib/utils";
import { logout } from "@/services/login/logout";

const LINKS = [
  { href: "/admin/events", label: "Events" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/attendees", label: "Attendees" },
  { href: "/admin/fees", label: "Fees" },
  { href: "/admin/social-media", label: "Social" },
  { href: "/admin/validate", label: "Validate" },
];

/** Shared navigation across every /admin/* page. */
export function AdminNav() {
  const pathname = usePathname();

  // The login screen shares this layout but is not part of the console. Checked
  // here rather than by splitting the route group, which would move every admin
  // page for the sake of one exception.
  if (pathname === ADMIN_LOGIN_PATH) return null;

  return (
    <header className="border-b bg-card">
      <nav className="mx-auto flex max-w-5xl items-center gap-1 px-6 py-3">
        <span className="mr-4 font-semibold">Admin</span>

        {LINKS.map((link) => {
          const active = pathname.startsWith(link.href);
          return (
            <Link
              key={link.href}
              href={link.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "rounded-lg px-3 py-1.5 text-sm transition",
                active
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {link.label}
            </Link>
          );
        })}

        {/*
          A form rather than a click handler, so signing out is a POST the
          framework's origin check covers. The action deletes the cookie and
          redirects; every other tab follows on its next request, with none of
          the cross-tab notification the browser-storage session needed.
        */}
        <form action={logout} className="ml-auto">
          <Button variant="ghost" type="submit">
            Sign out
          </Button>
        </form>
      </nav>
    </header>
  );
}
