package cache

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// Ranking is the sorted-set contract, beside Lists rather than folded into it.
//
// Lists is generation-based key/value bytes. It has no sorted-set operation, and
// giving it one would smuggle a second contract into an interface whose whole
// value is that domains depend on something small. A leaderboard needs
// ZINCRBY-shaped writes and a ranged read; those are a different thing, so this
// is a different interface.
//
// # Everything here is derived, and the ledger is the record
//
// Constitution Principle XI: no second store may hold an authoritative ranking,
// and no ranking may be presented that the ledger cannot reproduce. Losing this
// store costs latency while it rebuilds; it must never cost a point. Two
// consequences show up directly in the method set:
//
//   - Apply carries the ledger entry's OWN timestamp, never time.Now(). An
//     adjustment dated inside a closed window counts by its own date, and a
//     closed window's aggregate therefore stays stable.
//   - Awarding must not depend on this. Every method may fail, and a caller's
//     correct response is to carry on: the write already committed.
//
// # The window is in the key, so a window change needs no invalidation
//
// A different window is a different key. The admin moving the window produces a
// miss that rebuilds from the ledger, and the old keys expire on their own —
// strictly better than a generation counter, which can fail AFTER a committed
// change and leave provably-wrong entries serving (research.md decision 2).
type Ranking interface {
	// Materialised reports whether this window has been built.
	//
	// It exists because a Redis ZSET CANNOT BE EMPTY: a window with no entries
	// leaves no key behind, so "empty" and "never built" are the same absence.
	// Without this marker the first award into an empty window would
	// materialise a ranking from one delta rather than from the ledger.
	Materialised(ctx context.Context, w Window) (bool, error)

	// Materialise replaces the window's contents with a full rebuild from the
	// ledger and marks it built — including when entries is empty, which is the
	// case the marker exists for.
	//
	// The TTL is set here and NEVER refreshed by a later Apply. That is
	// Principle VII's backstop doing its job: it caps how long drift from a
	// lost increment can survive. Refreshing on write would make a busy event's
	// drift immortal, which is the one thing a backstop must not permit.
	Materialise(ctx context.Context, w Window, entries []RankEntry) error

	// Apply moves one email's total by delta, at the ledger entry's own time.
	//
	// Incremental and never read-then-write: concurrent credits to one visitor
	// must all land, which mirrors Principle XI's rule for the database. A
	// window that is not materialised is left alone — applying a delta to a
	// window nobody has built would create a ranking of one.
	Apply(ctx context.Context, w Window, email string, delta decimal.Decimal, occurredAt time.Time) error

	// Admit adds a visitor the gate admitted to the window, on zero, at the
	// moment of admission (Constitution v9.0.0, spec 029 FR-008).
	Admit(ctx context.Context, w Window, email string, admittedAt time.Time) error

	// Top returns the highest-scoring entries, ranked.
	//
	// Ties break by who reached the score FIRST, which a ZSET score cannot
	// express on its own — a float64 has no room for a second ordering key —
	// hence the companion timestamp this interface tracks.
	Top(ctx context.Context, w Window, limit int) ([]RankEntry, error)

	// Page returns one slice of the ranking, ranked, starting at offset.
	//
	// Separate from Top rather than Top gaining an offset, because Top's
	// callers ask a different question — "who is winning" — and every one of
	// them would have to grow an argument that is always zero. The leaderboard
	// table is the only caller that pages.
	Page(ctx context.Context, w Window, offset, limit int) ([]RankEntry, error)

	// Count returns how many competitors the window holds.
	//
	// The pager needs a total, and a ranking read that fetched every row just
	// to count them would defeat the accelerator it is reading from. A sorted
	// set answers this natively.
	Count(ctx context.Context, w Window) (int64, error)

	// Rank returns one email's position and score, and false when the email has
	// no entry in this window.
	Rank(ctx context.Context, w Window, email string) (RankEntry, bool, error)

	// Drop discards a window's keys, so its next read rebuilds from the ledger.
	// Used when a duration is saved: a ranking cached for it earlier has missed
	// every entry applied while a different duration was set.
	Drop(ctx context.Context, w Window) error

	// Enabled reports whether this is a real store. False for NoOpRanking, so a
	// caller can skip work it knows will be discarded.
	Enabled() bool
}

// Window is one event's ranking period. Zero times mean unbounded, which is the
// default "all time" ranking.
//
// From and To are half-open, [From, To): an entry exactly on the upper bound
// belongs to the next window. Anything else makes two adjacent windows
// double-count the instant they share.
type Window struct {
	EventID uuid.UUID
	From    time.Time
	To      time.Time
}

// RankEntry is one competitor's standing.
type RankEntry struct {
	Email string
	// Points may be negative: an admin adjustment is unrestricted, and a
	// ranking that clamped would disagree with the ledger it derives from.
	Points decimal.Decimal
	// LastAt is when this email last scored inside the window — the tie-break.
	LastAt time.Time
	// Rank is 1-based and set only by reads. It is not stored.
	Rank int
}

// --- NoOpRanking -----------------------------------------------------------

// NoOpRanking satisfies Ranking while storing nothing. It is what gets wired
// when the cache is disabled, so the kill switch stays a substitution rather
// than a branch inside the points domain (Principle VII, FR-021).
//
// Materialised returns false forever, so every read rebuilds from the ledger.
// That is slow and completely correct — which is the property that makes the
// kill switch safe to throw.
type NoOpRanking struct{}

func (NoOpRanking) Materialised(context.Context, Window) (bool, error) { return false, nil }
func (NoOpRanking) Materialise(context.Context, Window, []RankEntry) error {
	return nil
}
func (NoOpRanking) Apply(context.Context, Window, string, decimal.Decimal, time.Time) error {
	return nil
}
func (NoOpRanking) Admit(context.Context, Window, string, time.Time) error { return nil }
func (NoOpRanking) Top(context.Context, Window, int) ([]RankEntry, error)  { return nil, nil }
func (NoOpRanking) Page(context.Context, Window, int, int) ([]RankEntry, error) {
	return nil, nil
}
func (NoOpRanking) Count(context.Context, Window) (int64, error) { return 0, nil }
func (NoOpRanking) Rank(context.Context, Window, string) (RankEntry, bool, error) {
	return RankEntry{}, false, nil
}
func (NoOpRanking) Drop(context.Context, Window) error { return nil }
func (NoOpRanking) Enabled() bool                      { return false }

// compile-time check
var _ Ranking = NoOpRanking{}
