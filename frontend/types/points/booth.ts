/**
 * The booth operator's wire types.
 *
 * As with the till, points and awards arrive as decimal STRINGS. A JSON number
 * is an IEEE double, and a balance that rounds is a balance that stops
 * reconciling against the ledger.
 */

/** What a booth scan resolves to (`GET /api/v1/game-master/scan/:ticket_code`). */
export type BoothScan = {
  /**
   * Always "valid" for a resolvable ticket — INCLUDING at the limit (FR-100).
   * Validity and remaining allowance are two separate facts, and an operator
   * shown "invalid" for a spent allowance would turn a legitimate visitor away.
   */
  status: string;
  ticket: {
    id: string;
    code: string;
    visitor_name: string;
    visitor_email: string;
    email_is_placeholder: boolean;
  };
  booth: { name: string; award: string };
  limit: {
    /** null means UNLIMITED. Not zero, and not a large number — both read wrong. */
    max_per_ticket: number | null;
    /** This booth's count for this ticket. */
    already_awarded: number;
  };
  /** The ticket's total across every booth, derived from the same claim rows. */
  games_played: number;
};

/** A granted award (`POST /api/v1/game-master/award`). */
export type AwardRecorded = {
  entry_id: string;
  visitor_name: string;
  points_awarded: string;
  balance_after: string;
  already_awarded: number;
  games_played: number;
};
