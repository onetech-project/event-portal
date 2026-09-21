/**
 * What signing in returns.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

export type LoginResponse = {
  /**
   * The session credential (spec 030). OPAQUE — roughly 43 characters of
   * randomness, with nothing inside to read.
   *
   * It replaced a JWT called `token`, and the rename is load-bearing: anything
   * still reading `token` now reads `undefined` and fails at its next call,
   * rather than quietly presenting an empty credential and being refused for a
   * reason nobody can trace back to this field.
   *
   * There is no second credential. It lasts as long as the session does, is
   * never rotated, and is never exchanged for anything — using the session is
   * what extends it, and the API does that itself.
   */
  session_token: string;
  /**
   * The session's end AS OF THIS RESPONSE. With refresh on, every subsequent
   * request pushes it forward and no response reports the new value — so this
   * is a lower bound on the truth from the moment it arrives, which is exactly
   * what `staff_session_expiry` needs it to be.
   */
  expires_at: string;
  /**
   * Who the caller now is. Optional on the wire so a response from an older API
   * still parses; the workspace cookie is simply not written when it is absent,
   * and the gatekeeper treats that as "cannot tell" rather than as a refusal.
   */
  actor?: {
    user_id: string;
    display_name: string;
    /**
     * The tenant or booth this account acts AS — what the operator header
     * names. Null for an Admin, a Gate Keeper and a Super Admin, who act as no
     * organisation.
     */
    organisation_name?: string | null;
    role: string;
    scope_kind: string;
    event_id: string | null;
    tenant_id: string | null;
    booth_id: string | null;
    /** The acting event's colour; null for a Super Admin and for an
     *  unbranded event, which the frontend treats identically. */
    brand_primary_color?: string | null;
  };
};

/**
 * What `POST /api/v1/auth/token` returns: a stateless bearer token for an API
 * consumer (spec 030 US4).
 *
 * THIS APPLICATION NEVER HOLDS ONE. The console presents the session cookie,
 * which the API resolves against the database on every request, so a revocation
 * reaches it immediately. A stateless token is accepted on its signature alone
 * and survives revocation until it expires, which is why nothing here stores
 * one and why the `Authorization` header slot is left empty by `lib/server/api.ts`.
 *
 * The type exists so a future non-browser consumer of this codebase has the
 * shape, and so the two carriers are visibly different things.
 */
export type StaffTokenResponse = {
  token: string;
  /** `iat + JWT_TTL`, and fixed: the token cannot refresh itself. */
  expires_at: string;
};
