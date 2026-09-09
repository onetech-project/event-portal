/**
 * What signing in returns.
 *
 * Wire types mirroring the API contracts under specs/. Money fields arrive as
 * decimal strings (e.g. "150000.00") so no precision is lost in JSON — format
 * them with `formatCurrency` rather than doing arithmetic on them.
 */

export type LoginResponse = {
  token: string;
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
