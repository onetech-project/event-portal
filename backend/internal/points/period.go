package points

import (
	"fmt"
	"time"

	"github.com/manjo/ticketing/backend/pkg/timezone"
)

// The reset period a booth's award limit is counted over (FR-071).

// Period kinds. These are machine values: they appear in a database CHECK and
// on the wire, unlike anything a screen displays.
const (
	PeriodLifetime = "LIFETIME"
	PeriodDay      = "DAY"
	PeriodWeek     = "WEEK"
	PeriodMonth    = "MONTH"
)

// lifetimeStart is the sentinel a non-resetting limit counts under.
//
// A sentinel rather than a NULL so that LIFETIME is ONE ROW like every other
// period and the guarded claim needs no branch on period kind. The alternative
// — a nullable period_start — would make the primary key ineffective for
// exactly the case that must never reset, since PostgreSQL treats NULLs in a
// unique index as distinct and every award would get its own row.
var lifetimeStart = time.Date(1, time.January, 1, 0, 0, 0, 0, time.UTC)

// jakarta is the zone every period boundary is computed in (FR-071).
//
// ─────────────────────────────────────────────────────────────────────────────
// MOVED TO pkg/timezone AND MADE CONFIGURABLE (2026-09-10).
//
// This was a hardcoded `LoadLocation("Asia/Jakarta")`, duplicated verbatim in
// `internal/notification/time.go`, and the note here asked for exactly this:
// "a THIRD caller should extract it to pkg/ rather than continue the pattern".
// The duplication existed because Principle II forbids one domain importing
// another, so the shared value belongs under pkg/.
//
// THE ORIGINAL OBJECTION IS ANSWERED, NOT OVERRULED. The zone was hardcoded
// because "a wrong zone here would silently shift a boundary rather than fail
// loudly". It is now APP_TIMEZONE (default Asia/Jakarta), and `config.Load()`
// resolves it at startup and REFUSES TO START on a name it cannot load — so a
// wrong value is loud, which is what the note was protecting.
//
// THE SERVER STILL RUNS TZ=UTC, and this conversion is still the whole
// requirement. A boundary taken from the process clock lands at 07:00 WIB —
// mid-morning, during an event — so a visitor's daily allowance would refill
// while the gates were open and an admin who set "5 per day" would not get the
// day they meant.
// ─────────────────────────────────────────────────────────────────────────────
func jakarta() *time.Location { return timezone.Current() }

// PeriodStart is the calendar date the period containing `at` opens.
//
// ## It returns a DATE, and the distinction matters
//
// The value is a LABEL for a bucket, not an instant. It is computed from the
// Jakarta calendar and then returned as midnight UTC, so nothing downstream can
// convert it into a different day: a `time.Time` carrying a zone would be
// re-interpreted by whatever it is handed to, and the column it lands in is a
// bare `DATE` with no zone of its own.
//
// ## The boundaries
//
//	DAY      the Jakarta calendar day
//	WEEK     the MONDAY of that Jakarta week
//	MONTH    the 1st of that Jakarta month
//	LIFETIME a fixed sentinel, identical for every instant
func PeriodStart(kind string, at time.Time) (time.Time, error) {
	if kind == PeriodLifetime {
		return lifetimeStart, nil
	}

	local := at.In(jakarta())
	year, month, day := local.Date()

	switch kind {
	case PeriodDay:
		return date(year, month, day), nil
	case PeriodWeek:
		// Monday-start. Go counts Sunday as 0, so shifting by 6 and taking the
		// remainder turns Monday into 0 — the arithmetic that is wrong in every
		// implementation that forgets Sunday is not the last day of the week
		// here.
		offset := (int(local.Weekday()) + 6) % 7
		return date(year, month, day).AddDate(0, 0, -offset), nil
	case PeriodMonth:
		return date(year, month, 1), nil
	default:
		// An unknown kind is refused rather than defaulted. Both defaults are
		// wrong in a different direction: LIFETIME would silently stop a limit
		// resetting, DAY would silently make it reset.
		return time.Time{}, fmt.Errorf("%w: unknown award period %q", ErrNotFound, kind)
	}
}

// date builds a zoneless calendar date. UTC is the carrier, not a claim about
// when the day began.
func date(year int, month time.Month, day int) time.Time {
	return time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
}

// ResolvedLimit is a booth's limit and period after inheritance is applied.
type ResolvedLimit struct {
	// Max is nil for UNLIMITED. Already resolved against the event, so a caller
	// never sees the INHERIT state.
	Max *int32
	// Period is one of the constants above, never empty.
	Period string
}

// DescribePeriod renders a period for the refusal an operator reads (FR-100).
//
// "5 today", never "5". An operator who cannot tell a spent day from a spent
// lifetime cannot tell the visitor when to come back, which is the whole reason
// the message names the period at all.
func DescribePeriod(kind string) string {
	switch kind {
	case PeriodDay:
		return "today"
	case PeriodWeek:
		return "this week"
	case PeriodMonth:
		return "this month"
	default:
		return "in total"
	}
}
