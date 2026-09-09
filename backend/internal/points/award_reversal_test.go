package points_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

/*
Removing a booth award (spec 027 FR-186, Constitution Principles XI and XII).

These hold three rules in place, and the second and third are the ones a
plausible implementation gets wrong:

  - A removal REVERSES by appending. The award's ledger entry survives; the
    balance falls because two entries sum. Deleting is forbidden outright and
    the table's trigger refuses it anyway.

  - The second removal is refused BY THE UNIQUE INDEX, not by a count read into
    Go. The tell is that the ledger does not grow on the retry — a read-then-write
    guard would still admit a racing second write.

  - The booth's per-ticket CLAIM IS NOT RELEASED. Reversing points is not a
    claim that the visitor never played, so the ticket stays spent against the
    limit and games-played is unchanged. This is the one that looks like a bug
    until you read the requirement: the control says "remove" and an undo that
    left the allowance spent reads as half an undo.
*/

// oneAward reads the booth's Activity list, which is the only place an award has
// an id: `booth_ticket_awards` is a per-period counter with no per-award row.
func oneAward(t *testing.T, f fixture, boothID uuid.UUID) points.GrantedAward {
	t.Helper()
	awards, _, err := f.svc.BoothAwards(context.Background(), f.eventID, boothID,
		points.LeaderboardRequest{Limit: 50})
	require.NoError(t, err)
	require.Len(t, awards, 1, "expected exactly one live award")
	return awards[0]
}

func reverse(t *testing.T, f fixture, boothID, entryID uuid.UUID) error {
	t.Helper()
	return f.svc.ReverseBoothAward(context.Background(), points.ReverseAwardRequest{
		EventID: f.eventID, BoothID: boothID, EntryID: entryID, Admin: f.cashier,
	})
}

func TestRemovingAnAwardReversesThePointsAndKeepsTheHistory(t *testing.T) {
	f := newFixture(t, &noRanking{})
	booth := f.boothWithLimit(t, nil)

	_, err := f.award(t, booth)
	require.NoError(t, err)

	award := oneAward(t, f, booth)
	before := balanceOf(t, f, award.Email)
	require.True(t, before.GreaterThan(decimal.Zero),
		"the award credited nothing, so a reversal would prove nothing")

	require.NoError(t, reverse(t, f, booth, award.ID))

	// The balance is back where it started, and it moved by SUMMING rather than
	// by anything being edited.
	assert.True(t, balanceOf(t, f, award.Email).Equal(decimal.Zero),
		"balance after the reversal: %s", balanceOf(t, f, award.Email))

	// Both entries survive. Principle XII requires the original and its
	// correction to stay visible on the ledger; only the Activity list hides one.
	assert.Equal(t, 2, f.count(t, "visitor_point_ledger"),
		"the reversal did not append, or it removed something")

	var source string
	var reverses uuid.NullUUID
	var createdBy uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		SELECT source, reverses_ledger_entry_id, created_by
		  FROM visitor_point_ledger
		 WHERE reverses_ledger_entry_id IS NOT NULL`).Scan(&source, &reverses, &createdBy))

	assert.Equal(t, points.SourceAdminAdjustment, source,
		"a reversal is an admin adjustment, not a fifth source")
	assert.True(t, reverses.Valid)
	assert.Equal(t, award.ID, reverses.UUID, "the correction does not name what it cancels")
	assert.Equal(t, f.cashier, createdBy, "every entry names its author")

	// The correction cannot carry the booth: `source_scope` forces both
	// organisation columns NULL on an adjustment. The pointer above is the ONLY
	// link back, which is why the Activity list filters on it.
	var boothOnCorrection uuid.NullUUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		SELECT booth_id FROM visitor_point_ledger
		 WHERE reverses_ledger_entry_id IS NOT NULL`).Scan(&boothOnCorrection))
	assert.False(t, boothOnCorrection.Valid,
		"an ADMIN_ADJUSTMENT named a booth, which the source-scope CHECK forbids")
}

func TestARemovedAwardLeavesTheActivityList(t *testing.T) {
	f := newFixture(t, &noRanking{})
	booth := f.boothWithLimit(t, nil)

	_, err := f.award(t, booth)
	require.NoError(t, err)

	award := oneAward(t, f, booth)
	require.NoError(t, reverse(t, f, booth, award.ID))

	awards, matched, err := f.svc.BoothAwards(context.Background(), f.eventID, booth,
		points.LeaderboardRequest{Limit: 50})
	require.NoError(t, err)

	// The row is gone from the LIST and from the count that describes it. A
	// total still reporting one would leave the pager promising a row it will
	// never return.
	assert.Empty(t, awards)
	assert.Equal(t, int64(0), matched)

	// ...while the entry itself is untouched. This is the assertion that
	// separates "filtered" from "deleted".
	assert.Equal(t, 2, f.count(t, "visitor_point_ledger"))
}

func TestRemovingAnAwardTwiceIsRefusedAndTakesNothingFurther(t *testing.T) {
	f := newFixture(t, &noRanking{})
	booth := f.boothWithLimit(t, nil)

	_, err := f.award(t, booth)
	require.NoError(t, err)

	award := oneAward(t, f, booth)
	require.NoError(t, reverse(t, f, booth, award.ID))

	after := balanceOf(t, f, award.Email)

	err = reverse(t, f, booth, award.ID)
	require.Error(t, err)

	// A DIFFERENT answer from "no such award": an admin who clicked twice needs
	// to know the first click worked, not to go looking for an award that has
	// been in front of them all along.
	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, apperr.CodeAwardAlreadyReversed, appErr.Code)

	// Nothing further was taken. This is what proves the refusal came from the
	// unique index rather than from a check that a racing second write could
	// pass: the INSERT was attempted and rejected, so the ledger did not grow.
	assert.Equal(t, 2, f.count(t, "visitor_point_ledger"))
	assert.True(t, balanceOf(t, f, award.Email).Equal(after),
		"a second removal moved the balance again")
}

func TestARemovalDoesNotReleaseTheBoothsClaimOnTheTicket(t *testing.T) {
	/*
		FR-186's deliberate omission, and the reason it is asserted rather than
		assumed. "Remove" reads as undo, and releasing the allowance is the next
		thing an implementation reaches for — it would also rewrite games-played
		after the fact and let award-remove-award walk past a limit the booth set.
	*/
	one := int32(1)
	f := newFixture(t, &noRanking{})
	booth := f.boothWithLimit(t, &one)
	ticket := f.ticketID(t)

	_, err := f.award(t, booth)
	require.NoError(t, err)
	require.Equal(t, int32(1), f.awardedCount(t, booth, ticket))

	award := oneAward(t, f, booth)
	require.NoError(t, reverse(t, f, booth, award.ID))

	// The claim row is untouched: same count, and still one row. `f.count` is
	// not usable here — `booth_ticket_awards` has no `event_id`, because its key
	// is (booth, ticket, period) and the event is reachable through the booth.
	assert.Equal(t, int32(1), f.awardedCount(t, booth, ticket),
		"the reversal decremented the claim, so games-played was rewritten")

	var claims int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM booth_ticket_awards WHERE booth_id = $1`, booth).Scan(&claims))
	assert.Equal(t, 1, claims, "the reversal deleted the claim row")

	// And the allowance is still spent, which is what a visitor would actually
	// notice. The same refusal an ordinarily-spent allowance produces.
	_, err = f.award(t, booth)
	require.Error(t, err)

	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, apperr.CodeAwardLimitReached, appErr.Code,
		"the ticket became awardable again by having its award removed")
}

func TestAnAwardFromAnotherBoothCannotBeRemovedHere(t *testing.T) {
	f := newFixture(t, &noRanking{})
	booth := f.boothWithLimit(t, nil)
	other := f.boothWithLimit(t, nil)

	_, err := f.award(t, booth)
	require.NoError(t, err)
	award := oneAward(t, f, booth)

	// Scoped by booth as well as by event, so an entry id alone is not an
	// address. Reversing across a boundary would be a way to move points at a
	// booth the admin never named.
	err = reverse(t, f, other, award.ID)
	require.Error(t, err)

	var appErr *apperr.Error
	require.ErrorAs(t, err, &appErr)
	assert.Equal(t, apperr.CodeNotFound, appErr.Code)
	assert.Equal(t, 1, f.count(t, "visitor_point_ledger"), "it reversed anyway")
}
