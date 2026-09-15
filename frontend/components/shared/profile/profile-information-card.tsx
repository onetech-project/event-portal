import type { ReactNode } from "react";

import { RoleBadge } from "@/components/admin/users/role-badge";
import { Card, CardContent } from "@/components/ui/card";
import type { Profile } from "@/types/auth/profile";

/**
 * The profile's left card: who this account is (design node `1603-3433`;
 * spec 027 FR-224).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FOUR ROWS, AND THE FIRST ONE IS NOT IN THE DRAWING.
 *
 * The design puts `admin@vapefest.my` where the identity belongs, because it was
 * drawn before 2026-09-08 — when the Super Admin's email WAS their sign-in
 * credential. FR-007 withdrew that and migration 000033 dropped the unique index
 * behind it: `username` is now the only sign-in identifier any role has.
 *
 * Matching the drawing literally would ship a profile page that cannot tell a
 * user the name they sign in with. The Username row is therefore a CORRECTION,
 * not a liberty, and it goes first.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * EVERY ROW IS READ-ONLY. This page displays an account; it does not edit one.
 * Changing a display name, email or phone stays in user management (FR-189's
 * self exception), and a second entrance to it here would be two screens
 * disagreeing about which is authoritative.
 *
 * PHONE IS NOT SHOWN. Four rows, not five — FR-224 settles it. Mirroring the
 * create wizard's five-fact Access Summary (FR-210) was offered and declined.
 *
 * NO `"use client"`: it renders its props and holds nothing.
 */
export function ProfileInformationCard({
  profile,
}: Readonly<{ profile: Profile }>) {
  return (
    <Card>
      <CardContent className="space-y-6">
        <div>
          <h2 className="text-lg font-semibold">Profile Information</h2>
          <p className="text-sm text-muted-foreground">
            Your committee identity and system access levels
          </p>
        </div>

        <div className="flex items-center gap-4">
          <span
            aria-hidden
            className="flex size-16 shrink-0 items-center justify-center rounded-full bg-muted border border-border text-xl font-semibold"
          >
            {initialsOf(profile.display_name)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-xl font-semibold">
              {profile.display_name}
            </p>
            {/*
              THE SCOPE SUB-LINE, and its absence is a real state rather than a
              missing value. A Super Admin acts on no single event (FR-134), so
              there is no event to name — the line is not rendered at all, rather
              than rendered blank or filled with an invented name.

              It is the same value `SidebarShell`'s footer card calls `context`,
              which is the card this page is reached from.
            */}
            {profile.event_name ? (
              <p className="truncate text-sm text-brand">
                {profile.event_name}
              </p>
            ) : null}
          </div>
        </div>

        <dl className="divide-y divide-border">
          <ProfileRow label="Username" value={profile.username} />
          <ProfileRow label="Name" value={profile.display_name} />
          {/*
            AN EM DASH, never an empty cell and never "Not set" (FR-224, settled
            2026-09-11). `users.email` is nullable and CONTACT ONLY (A-19) —
            nothing authenticates on it and nothing looks an account up by it — so
            an account without one is ordinary rather than broken, and nothing in
            this system emails staff anyway (A-17). A blank cell reads as a page
            that failed to load.

            A PLAIN HYPHEN, and FR-205 already settled the glyph for the whole
            feature: "a value nobody recorded MUST render as a plain hyphen `-`,
            not an em dash … One placeholder glyph across the feature: two read
            as two different kinds of nothing." `lib/format.ts`'s `—` is for
            absent DATES and is deliberately not borrowed here.

            THE "LAST CHANGED" ROW DELIBERATELY DIFFERS and must not be made to
            match. A NULL there means the password has NEVER BEEN CHANGED since it
            was issued (FR-226) — a fact about the account, not missing data — so
            it renders words. Absent renders as a dash only where absent is all it
            means.
          */}
          <ProfileRow label="Email" value={profile.email ?? <Unset />} />
          <div className="flex items-center justify-between gap-4 py-3">
            <dt className="text-sm text-muted-foreground">
              Committee Position
            </dt>
            <dd>
              {/*
                Keyed on the ID, never the name: renaming a role is a display
                change that must not alter behaviour, and a badge keyed on
                `roles.name` loses its colour the day someone edits the row
                (FR-202, FR-205). `role` is the fallback label for an id outside
                the seeded five.
              */}
              <RoleBadge roleID={profile.role_id} name={profile.role} />
            </dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}

/**
 * A hyphen with a readable label, for a detail nobody recorded (FR-205).
 *
 * The same treatment `roster-columns.tsx` gives an unrecorded cell, and for the
 * reason stated there: the `aria-label` carries the meaning because neither a
 * hyphen nor a dash announces itself usefully. Without it, a screen reader
 * reaches the Email row and hears nothing at all.
 */
function Unset() {
  return (
    <span aria-label="not recorded" className="text-muted-foreground/60">
      -
    </span>
  );
}

function ProfileRow({
  label,
  value,
}: Readonly<{ label: string; value: ReactNode }>) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-sm font-medium">{value}</dd>
    </div>
  );
}

/** Up to two initials, matching the sidebar footer card this page is reached from. */
function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
