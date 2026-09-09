"use server";

import { type ActionResult } from "@/lib/action-state";
import { actionFailure, requireAdminSession } from "@/lib/server/action-result";
import { adminFetch } from "@/lib/server/api";
import type { IssuedCredential } from "@/types/points/admin";

/**
 * Creating, resetting and retiring staff (FR-041 to FR-053).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A PASSWORD IS NEVER TYPED BY ITS CREATOR — BUT IT IS NOW SENT.
 *
 * This said "no password is ever sent to the API" until 2026-09-08, when the
 * create wizard began matching design node 1439-3886: the browser GENERATES the
 * credential, shows it with reroll and copy, and submits it. `createUser` and
 * `updateUser` therefore both carry one.
 *
 * The rule that survived is the one that mattered: a creator never CHOOSES a
 * password. Both fields are fed by `proposePassword()` behind a readonly input;
 * neither is typed, and the API refuses anything shorter than it would itself
 * have issued. `createGateKeeper` below still sends none and still lets the API
 * issue one.
 *
 * What comes back — `initial_password` — must not be logged, stored, or
 * re-fetched; a creator who loses it issues a reset, which produces a different
 * password and ends every session the old one protected.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Every route is confined to the caller's own event by the API, which takes it
 * from the session. Nothing here names an event, and nothing should.
 */

export type NewStaffInput = {
  username: string;
  displayName: string;
  email?: string;
};

export type StaffResult = ActionResult<NewStaffInput> & {
  credential?: IssuedCredential;
};

/*
  THERE IS NO createTenantUser AND NO createBoothUser (FR-182).

  Both existed until 2026-09-07 and both are gone with the screens that called
  them. Deleting the pages alone would not have been enough: a "use server"
  action IS a reachable endpoint (Principle X), so an exported creator with no
  caller is still a way to create staff from a browser — the capability FR-182
  says must live in exactly one place that does not exist yet.

  The API routes behind them are UNTOUCHED. `POST /admin/tenants/:id/users` and
  `POST /admin/booths/:id/users` still serve, and the acceptance suite arranges
  its cashiers and game masters through them. What is gone is the console's way
  in, which is what the requirement is about.

  Until `/admin/user-management` lands the console genuinely cannot create a
  staff account. That gap is accepted and recorded, not bridged.
*/

/**
 * Creates a gate keeper on the caller's event (FR-049).
 *
 * Without this the role would be unreachable — seeded, permissioned, and
 * impossible to fill.
 */
export async function createGateKeeper(
  input: NewStaffInput,
): Promise<StaffResult> {
  return createUnder("/admin/gate-keepers", input);
}

async function createUnder(
  path: string,
  input: NewStaffInput,
): Promise<StaffResult> {
  try {
    await requireAdminSession();
    const credential = await adminFetch<IssuedCredential>(path, {
      method: "POST",
      body: {
        username: input.username,
        display_name: input.displayName,
        email: input.email,
      },
    });
    return { status: "success", credential };
  } catch (error) {
    return actionFailure<NewStaffInput>(error, { display_name: "displayName" });
  }
}

export type ResetResult = ActionResult<never> & { password?: string };

/**
 * Issues a new password and ends every session that user holds (FR-051).
 *
 * The session deletion is what makes the reset take effect: a signed-in
 * workspace never presents the password again, so changing the hash alone would
 * leave it working.
 */
export async function resetStaffPassword(userID: string): Promise<ResetResult> {
  try {
    await requireAdminSession();
    const { password } = await adminFetch<{ password: string }>(
      `/admin/users/${encodeURIComponent(userID)}/reset-password`,
      { method: "POST" },
    );
    return { status: "success", password };
  } catch (error) {
    return actionFailure<never>(error);
  }
}

/**
 * Retires an account (FR-053).
 *
 * Deactivation, never deletion: a user who awarded points stays in the table,
 * or the ledger entries naming them stop resolving.
 */
export async function deactivateStaff(
  userID: string,
): Promise<ActionResult<never>> {
  try {
    await requireAdminSession();
    await adminFetch(`/admin/users/${encodeURIComponent(userID)}/deactivate`, {
      method: "PATCH",
    });
    return { status: "success" };
  } catch (error) {
    return actionFailure<never>(error);
  }
}

/*
  THERE IS NO createAdmin EITHER (FR-182, FR-191).

  It posted to `/super-admin/admins`, the last creation-only staff screen, and it
  went with that screen on 2026-09-08. An Admin is now created through
  `createUser` on the Super Admin's surface, which is the same wizard every other
  role goes through — FR-042 still reserves the ADMIN ROLE to a Super Admin, but
  it no longer needs a route of its own to do it.

  The API endpoint `POST /super-admin/admins` is NOT removed; only this caller
  is.
*/

/*
  ─────────────────────────────────────────────────────────────────────────────
  USER MANAGEMENT (spec 027 FR-190 to FR-197).

  These are the ONLY place a staff account is created (FR-182). Each action
  authorises itself: hiding a control is not enforcement (Principle X), and
  FR-189 says so in its own text — an Admin's row controls render unavailable
  AND the API refuses the write regardless of what the screen drew.

  `scope` decides which surface answers. An event Admin's calls are confined to
  their own event by the API, which takes it from the session; a Super Admin's
  name the event explicitly, because they are bound to none (FR-005).
  ─────────────────────────────────────────────────────────────────────────────
*/

/** Which of the two renderings of this surface is calling (FR-191). */
export type UserScope = "admin" | "super-admin";

const basePath = (scope: UserScope) =>
  scope === "admin" ? "/admin/users" : "/super-admin/users";

export type NewUserInput = {
  username: string;
  displayName: string;
  email?: string;
  phone?: string;
  /**
   * The password the wizard GENERATED and showed before committing (FR-045 as
   * revised 2026-09-08, design node 1439-3886).
   *
   * Absent means "let the API issue one", which every other caller does. Present,
   * it is still a SYSTEM-generated value — the field that produced it is readonly
   * and offers only reroll and copy — so the rule that a creator never CHOOSES a
   * credential holds. The API refuses one shorter than it would have issued.
   */
  password?: string;
  /** Seeded role ids are a schema contract (SCHEMA.md §16). */
  roleID: number;
  tenantID?: string;
  boothID?: string;
  /** Required on the Super Admin's surface, ignored on the Admin's. */
  eventID?: string;
};

export type NewUserResult = ActionResult<NewUserInput> & {
  credential?: IssuedCredential;
};

/**
 * Creates a staff account of any role the caller may create (FR-190).
 *
 * The username is TYPED by the admin, not generated (FR-194), so it can collide
 * — usually with an account on another event they cannot see. The password is
 * the opposite case: issued here and disclosed exactly once (FR-045).
 */
export async function createUser(
  input: NewUserInput,
  scope: UserScope = "admin",
): Promise<NewUserResult> {
  try {
    await requireAdminSession();
    const credential = await adminFetch<IssuedCredential>(
      `${basePath(scope)}${queryFor(input)}`,
      {
        method: "POST",
        body: {
          username: input.username,
          display_name: input.displayName,
          email: input.email,
          phone: input.phone,
          password: input.password,
          role_id: input.roleID,
        },
      },
    );
    return { status: "success", credential };
  } catch (error) {
    return actionFailure<NewUserInput>(error, { display_name: "displayName" });
  }
}

export type EditUserInput = {
  id: string;
  username: string;
  email?: string;
  phone?: string;
  /**
   * A password the dialog PROPOSED (FR-196). Absent leaves the credential
   * alone; present, it replaces the old one and ends every session it
   * protected — in the same transaction as the rest of the edit, which is what
   * makes Cancel honest.
   */
  password?: string;
  /** Absent leaves the assignment alone; set, it MOVES the account (FR-193). */
  roleID?: number;
  tenantID?: string;
  boothID?: string;
  eventID?: string;
};

/**
 * Edits an account and, when a role is named, MOVES it (FR-193, FR-195).
 *
 * A move re-binds the SAME account: the username does not change and the
 * history it authored keeps pointing at it. Every session it holds ends as the
 * move commits, because the credential names the old scope until it is
 * replaced (FR-031).
 */
export async function updateUser(
  input: EditUserInput,
  scope: UserScope = "admin",
): Promise<ActionResult<EditUserInput>> {
  try {
    await requireAdminSession();
    await adminFetch(
      `${basePath(scope)}/${encodeURIComponent(input.id)}${queryFor(input)}`,
      {
        method: "PATCH",
        body: {
          username: input.username,
          email: input.email,
          phone: input.phone,
          password: input.password,
          role_id: input.roleID,
          tenant_id: input.tenantID,
          booth_id: input.boothID,
        },
      },
    );
    return { status: "success" };
  } catch (error) {
    return actionFailure<EditUserInput>(error);
  }
}

/**
 * SOFT-deletes an account (FR-192).
 *
 * The row survives: every column naming a user as an author is
 * `NOT NULL … ON DELETE RESTRICT`, so the sales and ledger entries it recorded
 * keep naming it. What goes is its place on every roster and its ability to
 * sign in — and its sessions, in the same transaction.
 *
 * DISTINCT from deactivation, which is reversible and keeps the row listed.
 */
export async function deleteUser(
  userID: string,
  scope: UserScope = "admin",
): Promise<ActionResult<never>> {
  try {
    await requireAdminSession();
    await adminFetch(`${basePath(scope)}/${encodeURIComponent(userID)}`, {
      method: "DELETE",
    });
    return { status: "success" };
  } catch (error) {
    return actionFailure<never>(error);
  }
}

/**
 * The scope segments the API takes as query parameters.
 *
 * They ride in the query rather than the body because the API reads them with
 * the same `optionalUUIDParam` helper every list filter uses — one way to name
 * an organisation, not two.
 */
function queryFor(input: {
  tenantID?: string;
  boothID?: string;
  eventID?: string;
}): string {
  const params = new URLSearchParams();
  if (input.tenantID) params.set("tenant_id", input.tenantID);
  if (input.boothID) params.set("booth_id", input.boothID);
  if (input.eventID) params.set("event_id", input.eventID);
  const query = params.toString();
  return query ? `?${query}` : "";
}
