package points_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

// A recognised visitor's own standing (spec 029 FR-022–FR-027, research R8).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE POINT OF EVERY TEST BELOW IS WHAT IS *NOT* THERE.
//
// A visitor outside the Top 20 is never told their number, on any surface or in
// any response (FR-026). The guarantee is that the rank is never COMPUTED for
// them — so these assert `Rank` is nil rather than that some serializer hid it.
// ─────────────────────────────────────────────────────────────────────────────

func (f fixture) standing(t *testing.T, email string) points.VisitorStanding {
	t.Helper()
	standing, err := f.svc.Standing(context.Background(), f.eventID, email)
	require.NoError(t, err)
	return standing
}

func requirePoints(t *testing.T, want string, got decimal.Decimal) {
	t.Helper()
	assert.True(t, got.Equal(decimal.RequireFromString(want)), "want %s, got %s", want, got)
}

func TestTheLeaderIsToldToDefendRatherThanToChase(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.creditAt(t, f.email, "100", at(2))
	f.creditAt(t, "bo@example.com", "50", at(2))

	standing := f.standing(t, f.email)

	require.NotNil(t, standing.Rank)
	assert.Equal(t, 1, *standing.Rank)
	assert.Equal(t, points.GapDefend, standing.Gap.Kind)
	// FR-024: first place is told nothing about a distance, because there is none.
	assert.True(t, standing.Gap.Points.IsZero())
	requirePoints(t, "100", standing.Points)
}

func TestAVisitorInsideTheTopTwentyIsToldTheDistanceToFirst(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	for i := range 7 {
		f.creditAt(t, fmt.Sprintf("player%02d@example.com", i), fmt.Sprintf("%d", (10-i)*100), at(2))
	}
	f.creditAt(t, f.email, "350", at(2))

	standing := f.standing(t, f.email)

	require.NotNil(t, standing.Rank)
	assert.Equal(t, 8, *standing.Rank)
	assert.Equal(t, points.GapFirst, standing.Gap.Kind)
	// 1000 (first place) − 350.
	requirePoints(t, "650", standing.Gap.Points)
}

func TestATieWithTheLeaderStillOwesOnePoint(t *testing.T) {
	// Equal totals are separated by who got there first (FR-129), so the later
	// arrival is second — and "need 0 more points to claim 1st place" would be
	// a lie to somebody who is not first.
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.creditAt(t, "bo@example.com", "100", at(1))
	f.creditAt(t, f.email, "100", at(2))

	standing := f.standing(t, f.email)

	require.NotNil(t, standing.Rank)
	assert.Equal(t, 2, *standing.Rank)
	requirePoints(t, "1", standing.Gap.Points)
}

func TestAVisitorOutsideTheTopTwentyIsNeverGivenARank(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	for i := range 25 {
		f.creditAt(t, fmt.Sprintf("player%02d@example.com", i), fmt.Sprintf("%d", (25-i)*100), at(2))
	}
	f.creditAt(t, f.email, "10", at(2))

	standing := f.standing(t, f.email)

	assert.Nil(t, standing.Rank, "a visitor below twentieth was given a rank")
	assert.Equal(t, points.GapTop20, standing.Gap.Kind)
	// Twentieth holds (25−19)*100 = 600; the visitor holds 10.
	requirePoints(t, "590", standing.Gap.Points)
}

// FR-027, changed 2026-09-17. On a board with room left the Top 20 is not the
// race — first place is — so the gap is the distance to first, and still with
// no rank for somebody who is not on the board.
//
// NOT ADMITTED, deliberately: since FR-008's clarification the same day an
// admitted holder is ON the board at zero, so the visitor this is about is one
// whose ticket the gate has not scanned yet.
func TestWithFewerThanTwentyOnTheBoardTheRaceIsForFirst(t *testing.T) {
	f := newFixture(t, &noRanking{}).notAdmitted(t).withPublishedEvent()
	f.creditAt(t, "bo@example.com", "100", at(2))

	standing := f.standing(t, f.email)

	assert.Nil(t, standing.Rank)
	assert.Equal(t, points.GapFirst, standing.Gap.Kind)
	// First place holds 100; the visitor holds nothing.
	requirePoints(t, "100", standing.Gap.Points)
	assert.True(t, standing.Points.IsZero())
}

func TestOnAnEmptyBoardFirstPlaceIsOnePointAway(t *testing.T) {
	f := newFixture(t, &noRanking{}).notAdmitted(t).withPublishedEvent()

	standing := f.standing(t, f.email)

	assert.Nil(t, standing.Rank)
	assert.Equal(t, points.GapFirst, standing.Gap.Kind)
	requirePoints(t, "1", standing.Gap.Points)
}

func TestAnAdmittedVisitorOnNoPointsHasAPlace(t *testing.T) {
	// FR-008, clarified 2026-09-17: the gate put them on the board. They have a
	// rank like anyone on it, and the race to first is theirs too.
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.creditAt(t, "bo@example.com", "100", at(2))

	standing := f.standing(t, f.email)

	require.NotNil(t, standing.Rank, "an admitted visitor on zero was given no place")
	assert.Equal(t, 2, *standing.Rank)
	assert.Equal(t, points.GapFirst, standing.Gap.Kind)
	requirePoints(t, "100", standing.Gap.Points)
	assert.True(t, standing.Points.IsZero())
}

func TestAFractionalGapRoundsUp(t *testing.T) {
	// "Need 50 more" when 50 leaves you half a point short is an understatement,
	// and the visitor finds out by earning 50 and still not being first.
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.creditAt(t, "bo@example.com", "100.50", at(2))
	f.creditAt(t, f.email, "50", at(2))

	standing := f.standing(t, f.email)

	requirePoints(t, "51", standing.Gap.Points)
}

func TestTheStandingCountsOnlyWhatFallsInsideTheWindow(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.creditAt(t, f.email, "100", at(1))
	f.creditAt(t, f.email, "30", at(5))
	f.setWindow(t, ptrTime(at(3)), nil)

	standing := f.standing(t, f.email)

	// The card shows the RANKING's figure, so the two cannot disagree (FR-023).
	requirePoints(t, "30", standing.Points)
	require.NotNil(t, standing.Rank)
	assert.Equal(t, 1, *standing.Rank)
}

func TestTheStandingCarriesTheCountdownTargetAndTheMission(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.creditAt(t, f.email, "10", at(2))

	standing := f.standing(t, f.email)

	// No leaderboard window is set, so the countdown counts to the event's own
	// end — the stub event's EndDate (research R21).
	assert.Equal(t, 2026, standing.EndsAt.Year())
	assert.Equal(t, 21, standing.EndsAt.Day())
	// The fixture's holder is through the gate and has claimed nothing today.
	assert.Equal(t, points.MissionOpen, standing.Mission.State)
	assert.EqualValues(t, 0, standing.Mission.UsedToday)
	assert.EqualValues(t, 1, standing.Mission.DailyLimit)
}
