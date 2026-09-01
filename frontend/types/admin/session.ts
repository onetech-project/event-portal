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
};
