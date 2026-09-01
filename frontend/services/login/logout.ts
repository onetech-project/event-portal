"use server";

import { redirect } from "next/navigation";

import { ADMIN_LOGIN_PATH } from "@/lib/admin/destination";
import { endSession } from "@/lib/server/session";

/**
 * Signs the admin out (frontend-architecture-refactor FR-011).
 *
 * Deleting the cookie is the whole of it, and that is enough for the case the
 * requirement actually names: a second tab opened before the sign-out. Under
 * browser storage that tab had to be told, through a storage event and an
 * in-memory listener set, because it was holding its own copy of the session in
 * React state. A cookie has no copies — the next request from either tab simply
 * arrives without one and the gatekeeper sends it to the login screen.
 *
 * What it does NOT do is revoke the token; see `endSession`.
 */
export async function logout(): Promise<never> {
  await endSession();
  redirect(ADMIN_LOGIN_PATH);
}
