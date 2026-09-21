"use client";

/**
 * The workspace plus, for a Super Admin, the event in the address (spec 030
 * FR-032). See `useStaffWorkspace.ts` for why the address rather than a prop.
 */

import { useParams } from "next/navigation";

import type { StaffEventSurface } from "@/lib/staff/workspace";

import { useStaffWorkspace } from "./useStaffWorkspace";

/**
 * The workspace and, for a Super Admin, the event the address names.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT THROWS BY DEFAULT, AND THAT IS THE USEFUL BEHAVIOUR.
 *
 * A Super Admin's screens are addressed by event, and a screen that cannot say
 * WHICH event must not fall back to acting on something else. An Admin's event
 * comes from their credential and never from the URL, so there is nothing to
 * read for them and the answer is never absent.
 *
 * `{ optional: true }` is for the ONE surface where "no event" is a meaningful
 * answer rather than a mistake: the fee form. On an event's detail tab it
 * writes that event's fee; on the platform's own fees page — addressed by no
 * event — it writes a GLOBAL fee applying to all of them. Both are correct, and
 * only the address distinguishes them, so a throw there would make one of the
 * two surfaces impossible.
 *
 * It was two hooks until they were merged, the second a five-line wrapper that
 * threw when the first returned null. One hook with an overload says the same
 * thing in one place, and the call sites read the same.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function useStaffEventSurface(): StaffEventSurface;
export function useStaffEventSurface(options: {
  optional: true;
}): StaffEventSurface | null;
export function useStaffEventSurface(options?: {
  optional?: boolean;
}): StaffEventSurface | null {
  // Both hooks run unconditionally whatever the options say — the rule is that
  // hook ORDER cannot vary between renders, and an early return after this
  // point would be the way to break it.
  const workspace = useStaffWorkspace();
  const params = useParams<{ id?: string | string[] }>();

  if (workspace === "admin") return { workspace };

  const raw = params?.id;
  const eventId = Array.isArray(raw) ? raw[0] : raw;
  if (eventId) return { workspace, eventId };

  // Outside both workspaces is already a throw, from `useStaffWorkspace` above:
  // "no event here" and "this screen does not belong here" are different
  // answers, and only the second is a mistake `optional` should swallow.
  if (options?.optional) return null;
  throw new Error(
    "useStaffEventSurface: a Super Admin screen whose address names no event",
  );
}
