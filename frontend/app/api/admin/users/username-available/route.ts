import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { UsernameAvailability } from "@/types/points/admin";

/**
 * Whether a username is still free (spec 027 FR-204).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A ROUTE HANDLER, BECAUSE THE CHECK RUNS FROM THE FIELD.
 *
 * The wizard asks on blur, which is the browser — and the browser has no API
 * address and cannot read the session cookie (Principle X). A GET route handler
 * is exactly the caller the frontend admits for that.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The SURFACE chooses the upstream, as it does for the organisation options.
 * Uniqueness is global (FR-009), so both answer identically — what differs is
 * only which permission the caller holds, and an Admin claiming the wider
 * surface is refused by the API rather than by this file.
 *
 * The answer is ADVISORY. `POST /admin/users` still refuses a taken name with a
 * 409 and the unique index still refuses two concurrent creations; nothing is
 * gated on this, because a check one round trip old can be wrong by the time it
 * matters.
 */
export async function GET(request: NextRequest) {
  const params = new URLSearchParams(request.nextUrl.searchParams);
  const superAdmin = params.get("scope") === "super-admin";
  params.delete("scope");

  const upstream = superAdmin
    ? "/super-admin/users/username-available"
    : "/admin/users/username-available";

  return proxyRead(() =>
    adminFetch<UsernameAvailability>(`${upstream}?${params.toString()}`),
  );
}
