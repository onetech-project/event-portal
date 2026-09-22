import type { PublicEntry, StandingGap } from "@/types/points/visitor";

/** The public board never carries anyone below twentieth (FR-007). */
export const PUBLIC_BOARD_SIZE = 20;

export type DerivedStanding = {
  /** Present only when the visitor is among the entries. */
  rank?: number;
  /** True when one of the entries is the visitor's own — what "YOU" marks. */
  onBoard: boolean;
  /**
   * The visitor's total AS THE LIVE BOARD HOLDS IT, falling back to the read
   * when the board cannot see them. See the note on staleness below.
   */
  points: string;
  gap: StandingGap;
};

/**
 * The visitor's place, derived from the LIVE board rather than re-read
 * (spec 029 data-model §3.3, research R8, R9).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * WHY THE CLIENT COMPUTES WHAT THE SERVER ALREADY SENT ONCE.
 *
 * `/me` answers the first render. After that, most of what makes a standing
 * move is OTHER PEOPLE: #9 overtakes and the visitor is tenth, with their own
 * total unchanged and nothing to re-read. Every stream frame carries the whole
 * Top 20, so the same table the server applied can be applied here, and the
 * chip follows within one frame instead of one poll.
 *
 * `/me` is re-read only when the frame says the visitor's OWN entry changed —
 * their total or their name — because that is the one thing the board's twenty
 * rows cannot tell them when they are not among them.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * WHICH IS WHY `ownPoints` IS THE FALLBACK AND NOT THE SOURCE (fixed
 * 2026-09-21). That re-read is an INVALIDATION: the frame's entries land now
 * and the fresh `/me` lands a round trip later, so for one render the visitor's
 * own row says 500 while the read still says 300. Anything measured from the
 * read in that window is wrong by exactly what they just earned — the card read
 * their old total and the pill overstated the climb. Whenever the board can see
 * the visitor at all it is the fresher of the two, so when it can, it wins; the
 * read is what answers for somebody the twenty rows cannot carry.
 *
 * IT NEVER YIELDS A RANK FOR SOMEBODY ABSENT FROM THE TWENTY. The rank comes
 * from the matched entry and from nowhere else, so the client cannot invent the
 * number the API refuses to compute (FR-026).
 *
 * It no longer yields a COUNT OF THE PEOPLE AHEAD either (2026-09-21). That
 * count existed for one sentence — "Need {N} more participants to claim 1st
 * place!" — and node 933-3173 replaced it with the points gap, which the
 * `first` kind has always carried. Nothing reads it, so nothing computes it.
 */
export function deriveStanding(
  entries: readonly PublicEntry[],
  ownEntryId: string | undefined,
  ownPoints: string,
): DerivedStanding {
  const own =
    ownEntryId === undefined
      ? undefined
      : entries.find((entry) => entry.entry_id === ownEntryId);
  const points = own?.points ?? ownPoints;
  const mine = Number(points);

  /*
    ONE RULE, WRITTEN ONCE. Both the visitor inside the twenty and the visitor
    on a board with room left are racing the same leader over the same
    distance; only their rank differs. Computing it twice would let a later
    change to the rule reach one of them and not the other.
  */
  const toFirst: StandingGap = {
    kind: "first",
    points: gapTo(entries[0]?.points, mine),
  };

  if (own !== undefined) {
    return own.rank === 1
      ? { rank: 1, onBoard: true, points, gap: { kind: "defend" } }
      : { rank: own.rank, onBoard: true, points, gap: toFirst };
  }

  /*
    FEWER THAN TWENTY ON THE BOARD: THE RACE IS FOR FIRST (FR-027, changed
    2026-09-17). Any point at all is a place on a board with room left, so
    joining it is not worth a sentence — and "1 more point to reach Top 20!"
    read like a different game from the one everybody on the board is counting.
    On an empty board `entries[0]` is absent, and the floor makes it one point.
  */
  if (entries.length < PUBLIC_BOARD_SIZE) {
    return { onBoard: false, points, gap: toFirst };
  }
  return {
    onBoard: false,
    points,
    gap: {
      kind: "top20",
      points: gapTo(entries[PUBLIC_BOARD_SIZE - 1]?.points, mine),
    },
  };
}

/**
 * `target − mine`, rounded UP and floored at 1 — the server's rule, restated
 * here because the two must agree at the moment a frame replaces the read.
 *
 * Rounded up because "need 50" when 50 leaves you half a point short is an
 * understatement the visitor discovers by earning 50 and still not being first.
 */
function gapTo(target: string | undefined, mine: number): string {
  const gap = Math.ceil(Number(target ?? 0) - mine);
  return String(Number.isFinite(gap) && gap > 1 ? gap : 1);
}
