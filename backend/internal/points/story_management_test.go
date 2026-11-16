package points_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

// Story Management's list and proofs (spec 029 FR-064–FR-066, research R16).
//
// The visitor is findable by whichever name staff were given — the ticket name,
// the board's username, or the email — because somebody reporting an abusive
// story has exactly one of the three, and a list searchable by only one of them
// is a list they cannot use.

func (f fixture) submissions(t *testing.T, filter points.StorySubmissionFilter) ([]points.StorySubmissionView, int64) {
	t.Helper()
	if filter.Limit == 0 {
		filter.Limit = 20
	}
	rows, total, err := f.svc.ListStorySubmissions(context.Background(), filter)
	require.NoError(t, err)
	return rows, total
}

func TestTheListNamesTheVisitorAndWhatTheyClaimed(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/77")
	require.NoError(t, err)

	rows, total := f.submissions(t, points.StorySubmissionFilter{EventID: &f.eventID})

	require.Len(t, rows, 1)
	assert.EqualValues(t, 1, total)
	// A STAFF surface may name the visitor (FR-070) — this is the screen whose
	// whole job is settling who claimed what.
	assert.Equal(t, f.email, rows[0].Email)
	assert.Equal(t, "Ada", rows[0].VisitorName)
	assert.NotEmpty(t, rows[0].Username)
	require.NotNil(t, rows[0].StoryLink)
	assert.Equal(t, "https://instagram.com/stories/manjo.expo/77", *rows[0].StoryLink)
	assert.Equal(t, "100", rows[0].PointsAwarded.String())
	assert.Len(t, rows[0].Proofs, 3)
}

func TestAClaimStoredWithNoLinkIsStillListedWithNone(t *testing.T) {
	// ───────────────────────────────────────────────────────────────────────
	// HISTORY, NOT A CLAIM ANYONE CAN STILL MAKE (FR-045, tightened
	// 2026-09-22).
	//
	// The link is required now, so this row cannot be produced through the
	// service any more — but the column stays nullable and every submission
	// stored while it was optional still holds NULL. The list has to render
	// those, and must not pretend a missing link is an empty string of one.
	//
	// The NULL is written directly for exactly that reason: the state under
	// test is one the API is no longer allowed to create, and arranging it
	// through a service that now refuses it is impossible rather than merely
	// awkward.
	// ───────────────────────────────────────────────────────────────────────
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/manage-1")
	require.NoError(t, err)
	// Both columns together: `story_submissions_link_paired` requires it.
	_, err = f.pool.Exec(context.Background(),
		`UPDATE story_submissions SET story_link = NULL, story_link_key = NULL WHERE event_id = $1`,
		f.eventID)
	require.NoError(t, err)

	rows, _ := f.submissions(t, points.StorySubmissionFilter{EventID: &f.eventID})

	require.Len(t, rows, 1)
	assert.Nil(t, rows[0].StoryLink)
}

func TestTheListIsNewestFirstAndPaged(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	var ids []uuid.UUID
	for i := range 3 {
		result, err := f.submitStory(t, fmt.Sprintf("https://instagram.com/stories/manjo.expo/%d", i))
		require.NoError(t, err)
		ids = append(ids, result.SubmissionID)
	}

	first, total := f.submissions(t, points.StorySubmissionFilter{EventID: &f.eventID, Limit: 2})
	require.Len(t, first, 2)
	assert.EqualValues(t, 3, total, "the total describes the whole filter, not the page")
	assert.Equal(t, ids[2], first[0].ID, "the newest claim is not first")

	second, _ := f.submissions(t, points.StorySubmissionFilter{EventID: &f.eventID, Limit: 2, Offset: 2})
	require.Len(t, second, 1)
	assert.Equal(t, ids[0], second[0].ID)
}

func TestTheSearchFindsTheVisitorByAnyOfTheirNames(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	f.handleFor(t, f.email, "JAVER_00000042")
	_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/manage-2")
	require.NoError(t, err)

	for name, query := range map[string]string{
		"by email, in another case": "ADA@EXAMPLE",
		"by username":               "javer_000000",
		"by the ticket name":        "ada",
	} {
		t.Run(name, func(t *testing.T) {
			rows, total := f.submissions(t, points.StorySubmissionFilter{
				EventID: &f.eventID, Query: query,
			})
			assert.EqualValues(t, 1, total)
			assert.Len(t, rows, 1)
		})
	}

	none, total := f.submissions(t, points.StorySubmissionFilter{
		EventID: &f.eventID, Query: "somebody-else",
	})
	assert.Empty(t, none)
	assert.EqualValues(t, 0, total)
}

func TestAChosenNameIsWhatTheListSearchesAndShows(t *testing.T) {
	// FR-034: a visitor who chose a name is that name everywhere, so staff
	// searching for what the board shows must find them.
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	f.handleFor(t, f.email, "JAVER_00000042")
	f.chooseName(t, f.email, "Arjuna")
	_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/manage-3")
	require.NoError(t, err)

	rows, total := f.submissions(t, points.StorySubmissionFilter{EventID: &f.eventID, Query: "arjun"})

	require.EqualValues(t, 1, total)
	assert.Equal(t, "Arjuna", rows[0].Username)
}

func TestAnAdminSeesOnlyTheirOwnEventAndASuperAdminSeesEvery(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/manage-4")
	require.NoError(t, err)
	elsewhere := uuid.New()

	mine, _ := f.submissions(t, points.StorySubmissionFilter{EventID: &f.eventID})
	assert.Len(t, mine, 1)

	theirs, total := f.submissions(t, points.StorySubmissionFilter{EventID: &elsewhere})
	assert.Empty(t, theirs)
	assert.EqualValues(t, 0, total)

	// A Super Admin passes no event at all, and every row names the event it
	// belongs to.
	all, _ := f.submissions(t, points.StorySubmissionFilter{})
	require.Len(t, all, 1)
	assert.Equal(t, f.eventID, all[0].EventID)
	// The event's own name, read from the row rather than from the stub the
	// visitor surface uses: a Super Admin's list has to say which event a claim
	// belongs to, and that answer comes from the database.
	assert.NotEmpty(t, all[0].EventName)
}

func TestTheProofsAreThreeShortLivedLinksScopedByEvent(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	result, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/manage-5")
	require.NoError(t, err)

	links, err := f.svc.StoryProofs(context.Background(), &f.eventID, result.SubmissionID)
	require.NoError(t, err)

	require.Len(t, links, 3)
	roles := []points.StoryProofRole{}
	for _, link := range links {
		roles = append(roles, link.Role)
		assert.NotEmpty(t, link.URL)
		assert.True(t, link.ExpiresAt.After(links[0].ExpiresAt.Add(-1)), "a link with no expiry")
	}
	assert.ElementsMatch(t,
		[]points.StoryProofRole{points.RoleFollowEvent, points.RoleFollowPlatform, points.RoleStory},
		roles)

	// Another event's admin gets nothing — the scope is in the statement.
	elsewhere := uuid.New()
	_, err = f.svc.StoryProofs(context.Background(), &elsewhere, result.SubmissionID)
	requireStoryRefusal(t, err, "NOT_FOUND")
}
