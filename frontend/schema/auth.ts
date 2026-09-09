import { z } from "zod";

/**
 * Staff sign-in, for every role that signs in by username.
 *
 * That is Tenant, Game Master, Admin and Gate Keeper — everyone except the
 * Super Admin, whose email sign-in keeps its own schema in
 * `schema/admin/login.ts`. The split mirrors the database: `users` carries a
 * CHECK admitting exactly one identifier per account, so an account cannot
 * satisfy both shapes and a single permissive schema would describe a row that
 * cannot exist.
 *
 * One definition shared by the action and the forms that submit to it. The
 * server remains the authority — the API refuses bad credentials regardless of
 * what passes here, and this only decides whether the request is worth making.
 */

/**
 * The shipped minimum (FR-019, A-21).
 *
 * A DEFAULT, not a rule: FR-019 makes the real policy deployment configuration.
 * This client-side check has to stay permissive enough never to refuse a
 * credential the deployment allows — it catches an empty box and an obvious
 * mistype, and is not the policy.
 *
 * Kept at 6 even though the API ISSUES 12, and the gap is deliberate. Raising
 * it to 12 would refuse a shorter password a deployment chose to allow, and a
 * client-side rule that refuses what the server accepts is worse than a loose
 * one: the person cannot get in and nothing explains why.
 *
 * It is NOT a length the input enforces. A six-slot, digits-only entry built to
 * this number is what made the Tenant and Game Master workspaces unreachable —
 * their 12-character alphanumeric credential fit neither. (Clarified
 * 2026-09-02.)
 */
export const STAFF_SECRET_MIN_LENGTH = 6;

export const staffSignInSchema = z.object({
  username: z
    .string()
    .trim()
    .min(1, "Username is required.")
    // No format rule. A username carries no event and the system imposes none
    // beyond global uniqueness (A-20), so anything a person can be given is
    // valid here and the API decides whether it exists.
    .max(100, "That username is too long."),
  password: z
    .string()
    .min(
      STAFF_SECRET_MIN_LENGTH,
      `Enter at least ${STAFF_SECRET_MIN_LENGTH} characters.`,
    ),
});

export type StaffSignInForm = z.infer<typeof staffSignInSchema>;
