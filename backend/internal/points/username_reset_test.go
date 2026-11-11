package points_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// Staff returning a visitor to their automatic name (spec 029 FR-041).
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS IS WHAT MAKES PRINCIPLE XII'S ACCEPTED EXPOSURE ACCEPTABLE.
//
// Anyone who knows an attendee's address can identify as them and rename them.
// The constitution accepts that, on the stated condition that staff can undo it
// in one action — so these tests are not about a convenience feature. They are
// the remedy the acceptance rests on, and the last one is the important one: a
// reset visitor must follow LATER prefix changes, or the remedy leaves them
// stranded under whatever prefix was current the day it was used.
// ─────────────────────────────────────────────────────────────────────────────

func TestAResetReturnsTheVisitorToTheirAutomaticName(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.handleFor(t, f.email, "JAVER_04817263")
	_, err := f.setUsername(t, "Arjuna")
	require.NoError(t, err)

	reset, err := f.svc.ResetUsername(context.Background(), f.eventID, f.email)
	require.NoError(t, err)

	assert.Equal(t, "JAVER_04817263", reset.Username)
	assert.True(t, reset.UsernameIsDefault)

	// And every surface agrees: the chosen row is gone, not overwritten.
	var rows int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM visitor_usernames WHERE event_id = $1 AND email = $2`,
		f.eventID, f.email).Scan(&rows))
	assert.Equal(t, 0, rows)
	assert.Equal(t, "JAVER_04817263", f.standing(t, f.email).Username)
}

func TestAResetVisitorFollowsLaterPrefixChanges(t *testing.T) {
	// The reason the reset DELETES rather than writing the default name in: a
	// stored name would freeze this one visitor out of the next rename (FR-037).
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.handleFor(t, f.email, "JAVER_04817263")
	_, err := f.setUsername(t, "Arjuna")
	require.NoError(t, err)
	_, err = f.svc.ResetUsername(context.Background(), f.eventID, f.email)
	require.NoError(t, err)

	// The prefix change, as the event domain performs it.
	_, err = f.pool.Exec(context.Background(), `
		UPDATE attendees a SET username = 'MANJOR_' || right(a.username, 8)
		  FROM ticket_types tt
		 WHERE tt.id = a.ticket_type_id AND tt.event_id = $1 AND a.username ~ '_[0-9]{8}$'`,
		f.eventID)
	require.NoError(t, err)

	assert.Equal(t, "MANJOR_04817263", f.standing(t, f.email).Username)
}

func TestResettingTwiceIsTheStateTheCallerAskedFor(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.handleFor(t, f.email, "JAVER_04817263")
	_, err := f.setUsername(t, "Arjuna")
	require.NoError(t, err)

	first, err := f.svc.ResetUsername(context.Background(), f.eventID, f.email)
	require.NoError(t, err)
	second, err := f.svc.ResetUsername(context.Background(), f.eventID, f.email)

	require.NoError(t, err, "a second reset is the state already asked for")
	assert.Equal(t, first, second)
}

func TestResettingAnAddressWithNoTicketHereIsRefused(t *testing.T) {
	// It has no automatic handle to return to — and accepting it would let the
	// endpoint confirm which addresses exist.
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	_, err := f.svc.ResetUsername(context.Background(), f.eventID, "stranger@example.com")

	requireStoryRefusal(t, err, apperr.CodeVisitorNotRegistered)
}

func TestAnAdminCannotResetAVisitorOfAnotherEvent(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	_, err := f.setUsername(t, "Arjuna")
	require.NoError(t, err)

	_, err = f.svc.ResetUsername(context.Background(), uuid.New(), f.email)

	// The ticket check is per EVENT, so another event's id finds no holder.
	requireStoryRefusal(t, err, apperr.CodeVisitorNotRegistered)
	assert.Equal(t, "Arjuna", f.standing(t, f.email).Username)
}

func TestAResetWakesTheBoard(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	_, err := f.setUsername(t, "Arjuna")
	require.NoError(t, err)
	changes := f.svc.Live().SubscribeChanges(f.eventID)
	defer changes.Close()

	_, err = f.svc.ResetUsername(context.Background(), f.eventID, f.email)
	require.NoError(t, err)

	select {
	case <-changes.C():
	case <-time.After(2 * time.Second):
		t.Fatal("a reset did not wake the board")
	}
	emails, all := changes.Drain()
	assert.False(t, all)
	assert.Equal(t, []string{f.email}, emails)
}
