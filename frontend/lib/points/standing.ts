import type { PublicEntry, StandingGap } from "@/types/points/visitor";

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
 * IT NEVER YIELDS A RANK FOR SOMEBODY ABSENT FROM THE TWENTY. The rank comes
 * from the matched entry and from nowhere else, so the client cannot invent the
 * number the API refuses to compute (FR-026).
 */
export const PUBLIC_BOARD_SIZE = 20;

export type DerivedStanding = {
  /** Present only when the visitor is among the entries. */
  rank?: number;
  /**
   * How many people stand between the visitor and first place — what "…more
   * participants" counts (FR-025, FR-027). `rank - 1` on the board; every entry
   * when the visitor is not on a board with room left, because all of them are
   * ahead. ABSENT below a full board: there, that count would be the rank
   * FR-026 withholds.
   */
  ahead?: number;
  /** True when one of the entries is the visitor's own — what "YOU" marks. */
  onBoard: boolean;
  gap: StandingGap;
};

export function deriveStanding(
  entries: readonly PublicEntry[],
  ownEntryId: string | undefined,
  ownPoints: string,
): DerivedStanding {
  const mine = Number(ownPoints);
  const own =
    ownEntryId === undefined
      ? undefined
      : entries.find((entry) => entry.entry_id === ownEntryId);

  if (own !== undefined) {
    return own.rank === 1
      ? { rank: 1, onBoard: true, gap: { kind: "defend" } }
      : {
          rank: own.rank,
          ahead: own.rank - 1,
          onBoard: true,
          gap: { kind: "first", points: gapTo(entries[0]?.points, mine) },
        };
  }

  /*
    FEWER THAN TWENTY ON THE BOARD: THE RACE IS FOR FIRST (FR-027, changed
    2026-09-17). Any point at all is a place on a board with room left, so
    joining it is not worth a sentence — and "1 more point to reach Top 20!"
    read like a different game from the one everybody on the board is counting.
    On an empty board `entries[0]` is absent, and the floor makes it one point.
  */
  if (entries.length < PUBLIC_BOARD_SIZE) {
    return {
      ahead: entries.length,
      onBoard: false,
      gap: { kind: "first", points: gapTo(entries[0]?.points, mine) },
    };
  }
  return {
    onBoard: false,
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
