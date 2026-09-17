package points_test

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// A visitor choosing their own name (spec 029 FR-034–FR-036).
//
// ─────────────────────────────────────────────────────────────────────────────
// TWO RULES, BOTH THE DATABASE'S, AND THAT IS WHY THIS IS DB-BACKED.
//
// Uniqueness is a unique index and the shape is a CHECK. A test against a mock
// would prove the mock refuses what it was told to refuse; what has to hold is
// that two visitors saving one name in the same instant leave ONE holder, and
// that a name shaped like an automatic one cannot be stored at all.
// ─────────────────────────────────────────────────────────────────────────────

func (f fixture) setUsername(t *testing.T, name string) (points.ChosenUsername, error) {
	t.Helper()
	return f.svc.SetUsername(context.Background(), f.eventID, f.email, name)
}

func (f fixture) storedUsername(t *testing.T) string {
	t.Helper()
	var name string
	err := f.pool.QueryRow(context.Background(),
		`SELECT username FROM visitor_usernames WHERE event_id = $1 AND email = $2`,
		f.eventID, f.email).Scan(&name)
	require.NoError(t, err)
	return name
}

func TestAVisitorsChosenNameIsSavedAndReplacesTheirDefault(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.handleFor(t, f.email, "JAVER_04817263")
	f.creditAt(t, f.email, "100", at(2))

	chosen, err := f.setUsername(t, "  Arjuna  ")
	require.NoError(t, err)

	// Trimmed, and no longer a default name.
	assert.Equal(t, "Arjuna", chosen.Username)
	assert.False(t, chosen.UsernameIsDefault)
	assert.Equal(t, "Arjuna", f.storedUsername(t))

	// And it is what every surface reads: the board included.
	standing := f.standing(t, f.email)
	assert.Equal(t, "Arjuna", standing.Username)
	assert.False(t, standing.UsernameIsDefault)
}

func TestChangingAgainReplacesTheNameRatherThanAddingOne(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	_, err := f.setUsername(t, "Arjuna")
	require.NoError(t, err)

	_, err = f.setUsername(t, "Bima")
	require.NoError(t, err)

	assert.Equal(t, "Bima", f.storedUsername(t))
	var rows int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM visitor_usernames WHERE event_id = $1`, f.eventID).Scan(&rows))
	assert.Equal(t, 1, rows, "one visitor holds one name at one event (FR-031)")
}

func TestANameTheRulesRefuseSaysWhichRuleItBroke(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	for name, input := range map[string]string{
		"empty":            "   ",
		"two characters":   "Ar",
		"twenty-five":      strings.Repeat("a", 25),
		"markup":           "<b>Arjuna</b>",
		"a control string": "Arjuna\nBima",
	} {
		t.Run(name, func(t *testing.T) {
			_, err := f.setUsername(t, input)

			requireStoryRefusal(t, err, apperr.CodeValidation)
		})
	}
}

func TestANameShapedLikeAnAutomaticOneIsReserved(t *testing.T) {
	// FR-035. A visitor holding `JAVER_00000042` would keep it through a prefix
	// change (FR-037) and would then be the one name that did not follow the
	// prefix — indistinguishable from a re-issue that failed.
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	_, err := f.setUsername(t, "JAVER_00000042")

	requireStoryRefusal(t, err, apperr.CodeValidation)
	assert.Contains(t, err.Error(), "automatic name")
}

func TestANameSomebodyElseHoldsIsRefusedWhateverItsCasing(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	// Another visitor at the same event holds it.
	_, err := f.pool.Exec(context.Background(),
		`INSERT INTO visitor_usernames (event_id, email, username) VALUES ($1, $2, $3)`,
		f.eventID, "bo@example.com", "Dotmod")
	require.NoError(t, err)

	_, err = f.setUsername(t, "dotmod")

	requireStoryRefusal(t, err, apperr.CodeUsernameTaken)
	assert.Contains(t, err.Error(), "This username is already taken.")
}

func TestTwoVisitorsSavingOneNameAtOnceLeaveExactlyOneHolder(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	// A second holder of a live ticket at this event: the stub answers for the
	// fixture's address only, so this one saves through the repository, which
	// is where the index lives.
	var wg sync.WaitGroup
	results := make([]error, 2)
	names := []string{"Dotmod", "DOTMOD"}
	emails := []string{f.email, "bo@example.com"}
	for i := range results {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, results[i] = f.repo.SetVisitorUsername(
				context.Background(), f.eventID, emails[i], names[i])
		}(i)
	}
	wg.Wait()

	succeeded := 0
	for _, err := range results {
		if err == nil {
			succeeded++
			continue
		}
		require.ErrorIs(t, err, points.ErrUsernameTaken)
	}
	assert.Equal(t, 1, succeeded, "two visitors ended up holding one name")
}

func TestAVisitorWhoseTicketWasWithdrawnCannotRename(t *testing.T) {
	// The token outlives the ticket — it is valid for thirty days — so the claim
	// is re-checked at the WRITE rather than trusted from the token.
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	_, err := f.svc.SetUsername(context.Background(), f.eventID, "stranger@example.com", "Arjuna")

	requireStoryRefusal(t, err, apperr.CodeVisitorNotRegistered)
}

func TestSavingANameWakesTheBoard(t *testing.T) {
	// FR-034: the board, the chip and every staff list show it within 5 s, which
	// begins with the stream being told.
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	changes := f.svc.Live().SubscribeChanges(f.eventID)
	defer changes.Close()

	_, err := f.setUsername(t, "Arjuna")
	require.NoError(t, err)

	select {
	case <-changes.C():
	case <-time.After(2 * time.Second):
		t.Fatal("saving a username did not wake the board")
	}
	emails, all := changes.Drain()
	assert.False(t, all, "a rename moved ONE visitor's name, not everyone's")
	assert.Equal(t, []string{f.email}, emails)
}
