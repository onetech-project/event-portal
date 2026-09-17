"use client";

import { useRef } from "react";

import { Store } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode } from "react";

import { ContentColumn } from "@/components/layout/content-column";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { SignOutButton } from "@/components/shared/sign-out-button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";

/** One navigable destination in the sidebar. */
export type ShellLink = {
  href: string;
  label: string;
  /** A lucide icon element, sized by the row. Design node 1109-7764. */
  icon: ReactNode;
  /**
   * Which labelled section it belongs under — "Main Menu", "System".
   *
   * A string rather than an enum so a workspace can name its own sections;
   * links with no group fall into the first one, which is what a workspace with
   * a single flat list wants.
   */
  group?: string;
};

type SidebarShellProps = {
  /** Names the workspace: "Super Admin", the tenant's name, the booth's name. */
  workspace: string;
  /**
   * The event's own logo, shown in the sidebar header.
   *
   * Null falls back to a mark rather than to nothing: a Super Admin acts on no
   * single event and so has no logo to wear, and an event that has not uploaded
   * one is the ordinary case rather than an error.
   */
  logoUrl?: string | null;
  /** The section label above the first group. */
  primaryGroup?: string;
  /** Secondary line under the workspace — the event, usually. Optional. */
  context?: string;
  links: readonly ShellLink[];
  /**
   * The workspace's profile page — where changing your own password lives
   * (FR-219, FR-224).
   *
   * OPTIONAL, and supplied only by the workspace that has one. The Admin's rail
   * is FR-218's list and carries no password entry, so the route needs a home:
   * losing it would leave FR-020's "no self-service recovery" as the only path,
   * which is a different product.
   *
   * BOTH CONSOLES NOW PASS ONE (2026-09-11). The Super Admin's used to pass
   * nothing, because its own rail still carried a "Your password" entry and an
   * unconditional link here would have given that console two routes to one
   * screen. FR-227 deleted the entry and the page behind it, so the asymmetry
   * went with them.
   *
   * The three operator workspaces pass nothing and have no profile page: they
   * are scanning surfaces with no sidebar, so there is no footer card to hang
   * one on (FR-224). Their accounts are re-credentialled by an admin reset
   * (FR-051) — a known open gap, recorded in the spec's Out of Scope.
   */
  profileHref?: string;
  /** The sign-out server action. Passed in, never imported here — see below. */
  signOut: () => void | Promise<void>;
  children: ReactNode;
};

/**
 * The dashboard chrome every staff workspace wears.
 *
 * ## Why it takes its links as data
 *
 * Five roles get a sidebar and each sees a different set of destinations. The
 * alternative — one component branching on role — would put the authorization
 * model in a navigation component, where it would drift from the seeded
 * permissions that actually decide access. Links are handed in by the layout
 * that already knows whose workspace it is; this component renders what it is
 * given and knows nothing about roles.
 *
 * **Rendering a link is not granting access.** A sidebar entry the actor cannot
 * use is a cosmetic defect; the request is still refused by the API, whose
 * authorization matches the route against the actor's granted set. Nothing here
 * is a security boundary and nothing here should ever become one.
 *
 * ## Why the sign-out action is a prop
 *
 * A shared component in `components/layout/` must not reach into one role's
 * services directory. Taking the action as a prop keeps this file free of any
 * particular workspace, and keeps sign-out a form POST — which is what puts it
 * behind the framework's origin check rather than a click handler that would
 * not be.
 */
export function SidebarShell({
  workspace,
  logoUrl = null,
  primaryGroup = "Main Menu",
  context,
  links,
  profileHref,
  signOut,
  children,
}: SidebarShellProps) {
  // The dialog submits the sign-out form; see the header below.
  const signOutForm = useRef<HTMLFormElement>(null);
  const pathname = usePathname();
  const active = activeHref(pathname, links);
  const groups = groupLinks(links, primaryGroup);
  const title = links.find((link) => link.href === active)?.label ?? workspace;

  return (
    <SidebarProvider>
      <Sidebar collapsible="icon">
        {/*
          HIDDEN when the rail collapses to icons.

          A wordmark in a 48px rail overflows its own container — visible in the
          collapsed screenshot as "JIV" running under the toggle. The shadcn
          pattern for anything that cannot survive the narrow state is to hide
          it outright rather than shrink it, which is what
          `group-data-[collapsible=icon]:hidden` does.

          The logo is the EVENT's when it has one. The fallback is a mark rather
          than the product wordmark: a Super Admin acts on no single event and
          an event that has not uploaded a logo is ordinary, so both land here.
        */}
        <SidebarHeader className="h-20 items-start justify-center border-b border-sidebar-border px-6 group-data-[collapsible=icon]:hidden">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoUrl}
              alt={workspace}
              className="h-10 object-contain"
            />
          ) : (
            /*
              The icon ALONE, with no name beside it. The workspace and the
              event it acts on are the footer card's job, and putting the name
              in both places rendered it twice — which the shell's own test
              caught as an ambiguous query before anyone saw the screen.
            */
            <span
              aria-hidden
              className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary"
            >
              <Store className="size-7" />
            </span>
          )}
        </SidebarHeader>

        {/*
          A real `nav` landmark. The shadcn sidebar renders only divs, so
          without this the console has NO navigation landmark at all — screen
          reader users lose the "jump to navigation" affordance the previous
          horizontal nav gave them, and the acceptance suite's
          `getByRole("navigation")` finds nothing. Caught by that suite, not by
          a unit test, which is the sort of thing it is for.
        */}
        {/*
          `py-4` only — NO horizontal padding.

          The collapsed rail centres its icons by arithmetic, not by
          `justify-center`: the rail is `--sidebar-width-icon` (48px), the
          group's own `p-2` takes 8px a side, and `SidebarMenuButton` collapses
          to exactly `size-8`. Adding `px-2` here stole another 16px, so the
          32px button no longer fitted and every icon sat left of centre — the
          difference from the shadcn example, which adds no padding of its own.
        */}
        <SidebarContent className="py-4">
          <nav aria-label="Workspace">
            {groups.map(([label, groupLinks]) => (
              <SidebarGroup key={label}>
                <SidebarGroupLabel className="text-[11px] font-semibold uppercase tracking-[1.1px] text-muted-foreground">
                  {label}
                </SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {groupLinks.map((link) => (
                      <SidebarMenuItem key={link.href}>
                        {/*
                        `render`, not `asChild`. This project's sidebar is the
                        Base UI variant, whose composition prop is `render` —
                        pass `asChild` and the Link renders as a CHILD of the
                        button instead of as the button, nesting an <a> inside a
                        <button>. Type-checking does not catch it; the markup is
                        simply invalid and the whole row stops behaving like a
                        link. `components/ui/button.tsx` carries the same
                        warning.
                      */}
                        <SidebarMenuButton
                          render={<Link href={link.href} />}
                          isActive={link.href === active}
                          tooltip={link.label}
                          /*
                            The active row is the event's colour on a wash of
                            itself. NO leading-edge bar: node 1244-4670 carries
                            that element at `h-0`, so it is present in the file
                            and renders nothing. An earlier version read the
                            element's existence as intent and gave it a height,
                            which drew a bar the design does not show.

                            Driven by the ACTIVE ATTRIBUTE rather
                            than a conditional class, so the styling follows the
                            same signal the sidebar already sets and cannot
                            disagree with `isActive`.

                            HOVER is styled here too, and had to be. The
                            vendored `sidebarMenuButtonVariants` sets
                            `hover:bg-sidebar-accent`, a neutral grey, so a
                            caller that styles only the active state gets that
                            grey for every other state. Overriding a vendored
                            component means overriding EVERY state it styles,
                            not only the one being designed (FR-166).

                            A PLAIN `hover:` and not `not-data-active:hover:`,
                            which the first attempt used. `tailwind-merge` can
                            only drop the vendored grey when the two classes
                            share a variant chain — against `not-data-active:`
                            it kept BOTH, leaving the outcome to `:not()`
                            specificity. That resolves correctly today, but
                            "the cascade happens to favour us" is exactly the
                            shape of the bug this file already has a test for.
                            A plain `hover:` is deduped, so the grey is GONE
                            from the element rather than merely outranked.

                            `data-active:hover:` then restates the active row's
                            fill for the hovered case. Two conditions beat one,
                            so the current row keeps its full treatment as the
                            pointer crosses it instead of dimming to the hover
                            wash. Half strength keeps the three states apart:
                            a hover as strong as active makes the "you are
                            here" marker follow the cursor down the list.

                            `data-active:` and NOT `data-[active=true]:`, which
                            is what this used to say and is why the row rendered
                            GREY instead of branded. The two compile to
                            different selectors — `[data-active]` against
                            `[data-active="true"]` — so `tailwind-merge` cannot
                            see them as the same utility. Both classes survived,
                            their specificity is equal, and CSS source order
                            then decided in favour of the vendored
                            `data-active:bg-sidebar-accent` in
                            `sidebarMenuButtonVariants`. Matching the syntax
                            upstream uses is what lets the merge drop the loser.
                          */
                          className="relative h-10.5 gap-3 rounded-[8px] text-sm font-medium hover:bg-primary/5 hover:text-foreground data-active:border data-active:border-primary/20 data-active:bg-primary/10 data-active:text-primary data-active:shadow-[0_0_15px_color-mix(in_srgb,var(--primary)_5%,transparent)] data-active:hover:bg-primary/10 data-active:hover:text-primary"
                        >
                          {link.icon}
                          {/*
                            A `span`, not a bare string. The sidebar collapses
                            by hiding `span` children and centring what remains
                            — a raw text node is not hidden, so the icons sat
                            left-aligned beside their own labels instead of
                            centring, which is what the shadcn examples wrap
                            for.
                          */}
                          <span>{link.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            ))}
          </nav>
        </SidebarContent>

        {/*
          The identity card the design puts at the foot of the sidebar: who is
          signed in, and which event they are acting on. Signing out lives in the
          header, where the design puts it.

          IT BECOMES A LINK when `profileHref` is given (FR-219), because that is
          where "Your password" went when it left the Admin's rail. Without one
          it stays a `div`: an identity rather than a control, kept out of the
          tab order rather than offering a press that does nothing.

          The label says "Your profile" since 2026-09-11, and the change is not
          cosmetic. This pointed at a bare password form until FR-224 built the
          page FR-219 had assumed existed; the destination now carries the
          account's identity as well as its credential, and a link announcing
          only the password would understate where it goes to anyone using a
          screen reader.

          COLLAPSED it becomes the avatar alone, inside a `SidebarMenuButton` so
          it collapses to the same `size-8` square as every nav row and lands on
          the same centre line. The name it loses comes back as the tooltip that
          button already shows when the rail is narrow.
        */}
        <SidebarFooter className="p-2">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                // A link where one was given, an identity otherwise. `div` keeps
                // it out of the tab order rather than offering a control that
                // does nothing when pressed.
                render={
                  profileHref ? (
                    <Link href={profileHref} aria-label="Your profile" />
                  ) : (
                    <div />
                  )
                }
                tooltip={
                  profileHref
                    ? "Your profile"
                    : context
                      ? `${workspace} — ${context}`
                      : workspace
                }
                /*
                  `p-0!` when collapsed, which the nav rows do not need.

                  A collapsed button is `size-8` with `p-2!`, leaving a 16px
                  content box — exactly a nav icon. The avatar is 32px, so it
                  overflowed that box and sat left of centre, clipped. Removing
                  the padding gives it the full 32px and puts it on the same
                  centre line as every icon above. It is the same trick
                  `SidebarMenuButton`'s own `lg` size uses.
                */
                className="h-auto gap-3 py-3 group-data-[collapsible=icon]:p-0! bg-muted! hover:bg-brand/20! hover:border hover:border-brand! transition-all"
              >
                <span
                  aria-hidden
                  className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold"
                >
                  {initialsOf(workspace)}
                </span>
                <span className="flex min-w-0 flex-col text-left">
                  <span className="truncate text-sm font-medium">
                    {workspace}
                  </span>
                  {context ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {context}
                    </span>
                  ) : null}
                </span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>

      {/*
        Deliberately NOT `SidebarInset`. That component hardcodes `<main>` with
        no render escape, and every page inside already renders its own — two
        `main` landmarks on one page, which is invalid and which the acceptance
        suite caught as a strict-mode selector violation.
        Editing `components/ui/sidebar.tsx` to fix it was rejected: that file is
        shadcn output and the next `shadcn add` would silently revert it. The
        layout classes are reproduced here, where they are ours to keep.
      */}
      {/*
        ─────────────────────────────────────────────────────────────────────
        `min-w-0` IS LOAD-BEARING. Without it every page in every staff
        workspace scrolls the WHOLE DOCUMENT sideways.

        This div is a flex ITEM of the sidebar wrapper's row, so it carries the
        flex default `min-width: auto` — it may not shrink below its content's
        min-content width, whatever `flex-1` says. A wide page therefore pushes
        this box past the viewport instead of letting its own scroll containers
        (the data table has two) do the scrolling.

        Measured in a real browser at a 1039px viewport, on
        /admin/user-management:

          as shipped            documentScrollWidth 1295, this box 1039 @ x=256
          min-width: 0          documentScrollWidth 1039, this box  783 @ x=256
          width:auto (no w-full) documentScrollWidth 1424  ← WORSE

        1295 − 1039 = 256 = the sidebar. So the box was taking the FULL viewport
        width while sitting after a 256px sidebar spacer.

        Note the third row: `w-full` is not the bug and removing it makes things
        worse, which is the trap — it looks like the redundant property and it is
        the one holding the upper bound.
        ─────────────────────────────────────────────────────────────────────
      */}
      <ContentColumn>
        <header className="flex h-20 shrink-0 items-center justify-between gap-2 border-b border-border px-6">
          <div className="flex items-center gap-3">
            {/*
              The trigger IS the chip the design draws to the left of the title
              — one control rather than a decorative box beside a hidden one.
            */}
            <SidebarTrigger className="size-7 rounded-[6px] border border-border bg-card" />
            <h2 className="text-lg font-semibold tracking-[-0.45px]">
              {title}
            </h2>
          </div>

          {/*
            Sign-out moved here from the sidebar footer (design node 1109-7764).
            Still a form rather than a click handler, so it is a POST the
            framework's origin check covers — the DIALOG submits it now
            (clarified 2026-09-16), so a mis-tap on an icon at thumb height no
            longer ends a session mid-task. The action clears the session and
            redirects; other tabs follow on their next request.
          */}
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <form ref={signOutForm} action={signOut}>
              <SignOutButton
                label="Sign out"
                title="Sign out?"
                description="You will be returned to the sign-in screen."
                confirmLabel="Yes, sign out"
                onConfirm={() => signOutForm.current?.requestSubmit()}
                className="size-9 rounded-full bg-foreground/5"
              />
            </form>
          </div>
        </header>
        <div className="flex flex-1 flex-col">{children}</div>
      </ContentColumn>
    </SidebarProvider>
  );
}

/**
 * The links in their labelled sections, in the order the sections first appear.
 *
 * A Map keyed on the label rather than a sort: the workspace's own ordering is
 * the one that matters, and sorting alphabetically would put "System" above
 * "Main Menu" on every screen.
 */
function groupLinks(
  links: readonly ShellLink[],
  primary: string,
): [string, ShellLink[]][] {
  const groups = new Map<string, ShellLink[]>();
  for (const link of links) {
    const label = link.group ?? primary;
    const existing = groups.get(label);
    if (existing) existing.push(link);
    else groups.set(label, [link]);
  }
  return [...groups.entries()];
}

/** Up to two initials for the footer avatar. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/**
 * The href of the ONE link the current page sits under, or null.
 *
 * It takes the whole set rather than judging each link alone, and that is
 * forced rather than stylistic. A per-link predicate cannot get this right: a
 * workspace root like `/super-admin` is a prefix of every other link beneath
 * it, so prefix-matching in isolation lights the root up on every page, and
 * exact-matching in isolation stops a section highlighting on its own detail
 * pages. Only the LONGEST match is the answer, and length is not knowable from
 * one link.
 *
 * Matching stops at a segment boundary, so `/super-admin/events` does not claim
 * a page at `/super-admin/event-types`.
 */
function activeHref(
  pathname: string,
  links: readonly ShellLink[],
): string | null {
  let best: string | null = null;
  for (const { href } of links) {
    const matches = pathname === href || pathname.startsWith(`${href}/`);
    if (matches && (best === null || href.length > best.length)) {
      best = href;
    }
  }
  return best;
}
