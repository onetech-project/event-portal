package points_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

/*
Period boundaries (FR-071).

────────────────────────────────────────────────────────────────────────────────
EVERY CASE HERE IS CHOSEN TO FAIL IF THE ZONE IS WRONG.

The server runs TZ=UTC and the boundary must be Asia/Jakarta, so the interesting
instants are the ones where the two disagree — between 17:00 and 24:00 UTC, which
is 00:00 to 07:00 the NEXT day in Jakarta. A test using only midday instants
passes under either zone and proves nothing.

Verified by mutation: swapping `jakarta()` for `time.UTC` in period.go fails
TheJakartaBoundaryDecidesTheDay, TheLateEveningUTCInstantIsTomorrowInJakarta and
AWeekIsAJakartaWeek.
────────────────────────────────────────────────────────────────────────────────
*/

// wib builds an instant from a Jakarta wall-clock reading.
func wib(y int, m time.Month, d, hh, mm int) time.Time {
	return time.Date(y, m, d, hh, mm, 0, 0, time.FixedZone("WIB", 7*60*60))
}

// day is the expected bucket label: a zoneless calendar date.
func day(y int, m time.Month, d int) time.Time {
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

func startOf(t *testing.T, kind string, at time.Time) time.Time {
	t.Helper()
	got, err := points.PeriodStart(kind, at)
	require.NoError(t, err)
	return got
}

func TestTheJakartaBoundaryDecidesTheDay(t *testing.T) {
	// One second apart, either side of midnight WIB.
	before := wib(2026, time.September, 2, 23, 59)
	after := wib(2026, time.September, 3, 0, 0)

	assert.Equal(t, day(2026, time.September, 2), startOf(t, points.PeriodDay, before))
	assert.Equal(t, day(2026, time.September, 3), startOf(t, points.PeriodDay, after))
}

func TestTheLateEveningUTCInstantIsTomorrowInJakarta(t *testing.T) {
	// 17:30 UTC is 00:30 the NEXT day in Jakarta. Under a UTC boundary this
	// lands on the earlier day, which is the defect the whole requirement is
	// about — an allowance refilling at 07:00 local, mid-event.
	at := time.Date(2026, time.September, 2, 17, 30, 0, 0, time.UTC)

	assert.Equal(t, day(2026, time.September, 3), startOf(t, points.PeriodDay, at))
}

func TestAWeekIsAJakartaWeekStartingMonday(t *testing.T) {
	// 2026-09-02 is a Wednesday; its week opens Monday 2026-08-31.
	monday := day(2026, time.August, 31)

	for _, at := range []time.Time{
		wib(2026, time.August, 31, 0, 0),     // the Monday itself
		wib(2026, time.September, 2, 12, 0),  // midweek
		wib(2026, time.September, 6, 23, 59), // the Sunday, still the same week
	} {
		assert.Equal(t, monday, startOf(t, points.PeriodWeek, at), "at %s", at)
	}

	// The following Monday opens a new week. Sunday→Monday is where an
	// implementation that treats Sunday as the first day gets it wrong.
	assert.Equal(t, day(2026, time.September, 7),
		startOf(t, points.PeriodWeek, wib(2026, time.September, 7, 0, 0)))
}

func TestAMonthIsAJakartaCalendarMonth(t *testing.T) {
	assert.Equal(t, day(2026, time.September, 1),
		startOf(t, points.PeriodMonth, wib(2026, time.September, 30, 23, 59)))
	assert.Equal(t, day(2026, time.October, 1),
		startOf(t, points.PeriodMonth, wib(2026, time.October, 1, 0, 0)))

	// The last instant of a month in WIB is still the previous month in UTC,
	// so this one also fails under the wrong zone.
	endOfMonth := time.Date(2026, time.September, 30, 17, 30, 0, 0, time.UTC) // 2026-10-01 00:30 WIB
	assert.Equal(t, day(2026, time.October, 1), startOf(t, points.PeriodMonth, endOfMonth))
}

func TestLifetimeIsOneBucketForEveryInstant(t *testing.T) {
	// Not a NULL, and not "now": a sentinel, so a non-resetting limit is ONE
	// row like every other period and the guarded claim needs no branch.
	first := startOf(t, points.PeriodLifetime, wib(2026, time.September, 2, 10, 0))
	second := startOf(t, points.PeriodLifetime, wib(2031, time.March, 14, 3, 0))

	assert.Equal(t, first, second)
	assert.Equal(t, day(1, time.January, 1), first)
}

func TestAnUnknownPeriodIsRefusedRatherThanDefaulted(t *testing.T) {
	// Both defaults are wrong in a different direction: LIFETIME would silently
	// stop a limit resetting, DAY would silently make it reset.
	_, err := points.PeriodStart("FORTNIGHT", time.Now())
	require.Error(t, err)

	_, err = points.PeriodStart("", time.Now())
	require.Error(t, err)
}

func TestTheBucketLabelCarriesNoZone(t *testing.T) {
	// It is a DATE, not an instant. A value carrying a zone would be
	// re-interpreted by whatever it is handed to, and could land in the column
	// as a different day than the one computed.
	got := startOf(t, points.PeriodDay, wib(2026, time.September, 2, 23, 59))

	assert.Equal(t, time.UTC, got.Location())
	assert.Equal(t, 0, got.Hour())
	assert.Equal(t, 0, got.Minute())
}

func TestThePeriodIsNamedInWordsAnOperatorCanRepeat(t *testing.T) {
	// FR-100: "5 today", never "5".
	assert.Equal(t, "today", points.DescribePeriod(points.PeriodDay))
	assert.Equal(t, "this week", points.DescribePeriod(points.PeriodWeek))
	assert.Equal(t, "this month", points.DescribePeriod(points.PeriodMonth))
	assert.Equal(t, "in total", points.DescribePeriod(points.PeriodLifetime))
}
