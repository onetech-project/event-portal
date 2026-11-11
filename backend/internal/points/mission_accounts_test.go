package points_test

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

// --- spec 029 FR-080: who the mission asks a visitor to follow ---------------

// followAccounts is the mission's accounts, through the standing's own route —
// the payload the page reads, not the struct behind it.
func (f fixture) followAccounts(t *testing.T) map[string]any {
	t.Helper()
	token, _, err := points.NewVisitorTokens(testVisitorSecret).Mint(f.eventID, f.email, time.Now())
	require.NoError(t, err)

	data := dataOf(t, f.me(t, token))
	mission, ok := data["mission"].(map[string]any)
	require.True(t, ok, "no mission in %v", data)
	accounts, ok := mission["accounts"].(map[string]any)
	require.True(t, ok, "no accounts in %v", mission)
	return accounts
}

// marksForLeaderboard lists one account for the event and points the mission at
// it — the row an organiser creates from Event Management.
func (f fixture) marksForLeaderboard(t *testing.T, platformID int, handle string) {
	t.Helper()
	_, err := f.pool.Exec(context.Background(), `
		INSERT INTO event_social_media (event_id, platform_id, url, username, leaderboard)
		VALUES ($1, $2, 'https://instagram.com/x', $3, TRUE)`, f.eventID, platformID, handle)
	require.NoError(t, err)
}

func TestTheMissionNamesTheEventsChosenAccountAndManjosOwn(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.svc.WithPlatform(points.Platform{Name: "Manjo", Instagram: "manjoindonesia"})
	f.marksForLeaderboard(t, 2, "manjo.expo")

	accounts := f.followAccounts(t)

	// The EVENT's account is a row its organiser marked; Manjo's is the
	// environment's, the same at every event.
	assert.Equal(t, "manjo.expo", accounts["follow_event"])
	assert.Equal(t, "manjoindonesia", accounts["follow_platform"])
	assert.Equal(t, "Manjo", accounts["platform_name"])
	// WITHOUT the '@', on both: the sigil is punctuation the page adds, and
	// sending it would make one account two strings.
	assert.NotContains(t, accounts["follow_event"], "@")
	assert.NotContains(t, accounts["follow_platform"], "@")
}

func TestAnEventThatHasChosenNoAccountSendsAnEmptyHandle(t *testing.T) {
	/*
		The ordinary state of a new event, and the page renders it as "our
		Instagram" (clarified 2026-09-16). It is NOT an error and MUST NOT fall
		back to Manjo's account — a mission that asked a visitor to follow the
		same account twice would waste one of its three proofs.
	*/
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.svc.WithPlatform(points.Platform{Name: "Manjo", Instagram: "manjoindonesia"})

	accounts := f.followAccounts(t)

	assert.Equal(t, "", accounts["follow_event"])
	assert.Equal(t, "manjoindonesia", accounts["follow_platform"])
}

func TestAListedAccountWithNoHandleIsNotTheMissionsAccount(t *testing.T) {
	// A footer mark needs only a URL, so most rows carry no handle. One of them
	// must never be mistaken for a choice nobody made.
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.svc.WithPlatform(points.Platform{Name: "Manjo", Instagram: "manjoindonesia"})
	_, err := f.pool.Exec(context.Background(), `
		INSERT INTO event_social_media (event_id, platform_id, url)
		VALUES ($1, 2, 'https://instagram.com/just-a-mark')`, f.eventID)
	require.NoError(t, err)

	assert.Equal(t, "", f.followAccounts(t)["follow_event"])
}
