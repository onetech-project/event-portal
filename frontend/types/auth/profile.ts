/**
 * The signed-in user's own account, as `GET /api/v1/auth/me` answers it
 * (spec 027 FR-224).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A READ AND NOT PART OF THE SESSION.
 *
 * Four of these fields are carried by nothing the console already holds.
 * `ActingContext` has the display name, the role and the scope KIND; it has no
 * username, no email, no event NAME and no `password_changed_at`, and the
 * session cookies have none of them either.
 *
 * Putting them in a cookie was rejected twice over: Principle XIII permits
 * caching a session's existence and expiry and nothing else, and
 * `password_changed_at` changes DURING a session — a cached copy would render
 * the old date immediately after the change that produced it, on the very
 * screen that made it. See research Decision 20.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export type Profile = {
  /**
   * The ONLY sign-in identifier, held by every role (FR-007).
   *
   * Design node 1603-3433 draws an EMAIL in the identity position, because it
   * was drawn before 2026-09-08 — when the Super Admin's address was still a
   * credential. The profile shows this instead, and also shows the email.
   */
  username: string;
  display_name: string;
  /**
   * Contact only, never a credential, and optional (A-19). Absent renders as
   * "Not set" — an account without one is ordinary, not broken, and nothing in
   * this system emails staff anyway (A-17).
   */
  email: string | null;
  /**
   * Keyed on for colour and glyph, never the name: renaming a role is a display
   * change that must not alter behaviour (FR-202, FR-205).
   */
  role_id: number;
  /** The server's own name, used only for a role outside the seeded five. */
  role: string;
  scope_kind: string;
  /**
   * The scope sub-line — the event an Admin acts on. Null for a Super Admin,
   * who acts on no single event, and the page then renders no sub-line rather
   * than a blank where a value is expected.
   */
  event_name: string | null;
  /**
   * Null means NEVER CHANGED SINCE ISSUE, not unknown (FR-226).
   *
   * It renders as "Never changed", which is a fact rather than a blank: the
   * account still holds the password its creator generated and handed over
   * (FR-043). It MUST NOT be substituted with a creation date.
   */
  password_changed_at: string | null;
};
