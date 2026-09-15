package timezone_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/timezone"
)

/*
The zone decides which CALENDAR DAY an instant falls on, which is the whole
reason it exists: an award period resets on a day boundary and a receipt prints
a date. Both are wrong by a whole day for instants in the seven hours before
midnight UTC, which is the middle of an Indonesian evening.
*/

func TestResolveLoadsAKnownZone(t *testing.T) {
	loc, err := timezone.Resolve("Asia/Jakarta")

	require.NoError(t, err)
	assert.Equal(t, "Asia/Jakarta", loc.String())
}

func TestResolveTreatsAnEmptyNameAsTheDefault(t *testing.T) {
	// An operator who has never thought about zones gets the right answer rather
	// than a startup error — every deployment so far is Indonesian.
	loc, err := timezone.Resolve("")

	require.NoError(t, err)
	assert.Equal(t, timezone.DefaultName, loc.String())
}

// THE REASON THIS IS AN ERROR AND NOT A FALLBACK.
//
// The zone was hardcoded in two domains until it became configuration, each
// noting that a wrong value "would silently shift a boundary rather than fail
// loudly". A Resolve that quietly returned the default on a typo would hand
// that property straight back: `APP_TIMEZONE=Asia/Jakata` would run, reset
// awards on the wrong day, and print the wrong dates, with nothing to attribute
// it to. config.Load() turns this error into a refusal to start.
func TestResolveRefusesAnUnknownZone(t *testing.T) {
	_, err := timezone.Resolve("Mars/Olympus_Mons")

	require.Error(t, err)
	assert.Contains(t, err.Error(), timezone.EnvVar,
		"the refusal must name the VARIABLE, or an operator cannot find what to fix")
	assert.Contains(t, err.Error(), "Mars/Olympus_Mons",
		"and the value, so the typo is visible in the message")
}

/*
CONVERSION CHANGES THE CALENDAR DAY, AND THAT IS THE POINT.

23:00Z on the 3rd is 06:00 WIB on the 4th. A ticket admitting then belongs to
Day 2; an unconverted receipt would tell its holder Day 1. This asserts the
DATE rather than the offset, because the date is what a reader acts on.
*/
func TestInMovesAnInstantAcrossTheDateLineIntoLocalMorning(t *testing.T) {
	utcEvening := time.Date(2026, time.September, 3, 23, 0, 0, 0, time.UTC)

	local := timezone.In(utcEvening)

	assert.Equal(t, 2026, local.Year())
	assert.Equal(t, time.September, local.Month())
	assert.Equal(t, 4, local.Day(), "23:00Z is the NEXT day in Jakarta")
	assert.Equal(t, 6, local.Hour())
}

func TestInPreservesTheInstant(t *testing.T) {
	// A zone change is a change of PRESENTATION. Nothing about the moment moves,
	// which is why storage is unaffected by any of this.
	at := time.Date(2026, time.September, 3, 23, 0, 0, 0, time.UTC)

	assert.True(t, timezone.In(at).Equal(at))
}

// Current is a `sync.OnceValue`, so it is resolved once and cannot be
// reassigned. Asserted because the alternative — a package-level variable set
// at startup — is racy under `go test` and gives every caller a way to be wrong
// about when it was assigned.
func TestCurrentIsStable(t *testing.T) {
	first := timezone.Current()
	second := timezone.Current()

	assert.Same(t, first, second)

	// The offset is +07:00 whichever way it resolved — the loaded zone or the
	// tzdata-less fallback. Indonesia has not observed DST since 1964, so this
	// holds for every date the system will ever compute.
	_, offset := timezone.In(time.Date(2026, time.January, 1, 0, 0, 0, 0, time.UTC)).Zone()
	assert.Equal(t, 7*60*60, offset)
}
