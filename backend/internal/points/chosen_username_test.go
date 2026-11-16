package points_test

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

// Spec 029 FR-034 and data-model §3.1: wherever a visitor's name is shown, a
// name they CHOSE wins over their default handle, and every reader says which it
// is. Fixture rows are written directly; the readers are what is under test.

// handleFor gives an attendee row at the fixture's event a default handle.
func (f fixture) handleFor(t *testing.T, email, handle string) {
	t.Helper()
	tag, err := f.pool.Exec(context.Background(), `
		UPDATE attendees a SET username = $3
		  FROM ticket_types tt
		 WHERE tt.id = a.ticket_type_id AND tt.event_id = $1 AND lower(a.email) = $2`,
		f.eventID, email, handle)
	require.NoError(t, err)
	require.EqualValues(t, 1, tag.RowsAffected(), "no attendee row for %s at this event", email)
}

func (f fixture) chooseName(t *testing.T, email, name string) {
	t.Helper()
	_, err := f.pool.Exec(context.Background(),
		`INSERT INTO visitor_usernames (event_id, email, username) VALUES ($1, $2, $3)`,
		f.eventID, email, name)
	require.NoError(t, err)
}

func standingOf(t *testing.T, page points.LeaderboardPage, email string) points.Standing {
	t.Helper()
	for _, group := range [][]points.Standing{page.Podium, page.Standings} {
		for _, s := range group {
			if s.Email == email {
				return s
			}
		}
	}
	t.Fatalf("%s is not on the board", email)
	return points.Standing{}
}

func TestAChosenNameWinsOnTheBoardAndSaysItWasChosen(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.handleFor(t, f.email, "manjo_00000001")
	f.creditAt(t, f.email, "50", at(1))

	before := standingOf(t, f.board(t, "", 20, 0), f.email)
	assert.Equal(t, "manjo_00000001", before.Username)
	assert.False(t, before.UsernameChosen, "a default handle is not a chosen name")

	f.chooseName(t, f.email, "Arjuna")

	after := standingOf(t, f.board(t, "", 20, 0), f.email)
	assert.Equal(t, "Arjuna", after.Username)
	assert.True(t, after.UsernameChosen)
}

func TestAChosenNameWinsInTheTableAndIsSearchable(t *testing.T) {
	// Four competitors so the fixture's visitor lands in the TABLE, which is the
	// ledger path rather than the podium's handle lookup.
	f := newFixture(t, &noRanking{})
	f.handleFor(t, f.email, "manjo_00000001")
	f.competitors(t, 3)
	f.creditAt(t, f.email, "1", at(1))
	f.chooseName(t, f.email, "Arjuna")

	page := f.board(t, "arju", 20, 0)

	require.Len(t, page.Standings, 1, "the chosen name must be searchable")
	assert.Equal(t, f.email, page.Standings[0].Email)
	assert.Equal(t, "Arjuna", page.Standings[0].Username)
	assert.True(t, page.Standings[0].UsernameChosen)
}

func TestTheLedgerShowsTheChosenName(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.handleFor(t, f.email, "manjo_00000001")
	f.creditAt(t, f.email, "5", at(1))
	f.chooseName(t, f.email, "Arjuna")

	rows, _, err := f.svc.Ledger(context.Background(), f.eventID, points.LedgerFilter{Limit: 10})

	require.NoError(t, err)
	require.NotEmpty(t, rows)
	assert.Equal(t, "Arjuna", rows[0].Username)
}
