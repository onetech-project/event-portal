package points_test

import (
	"context"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// Staff removing an abusive story submission (spec 029 FR-067–FR-069, R16).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE CREDIT IS NOT ERASED. IT IS ANSWERED.
//
// Principle XI makes the ledger append-only, so a removal is a second entry
// that reverses the first — which is what keeps "these points were granted and
// then removed, by whom and when" answerable afterwards. That is precisely the
// question a dispute asks, and an erasure cannot answer it.
// ─────────────────────────────────────────────────────────────────────────────

// creditedSubmission claims the mission once and returns the submission's id.
//
// A DISTINCT story each call. The link is required and one story may be claimed
// once (FR-045, FR-062), so a helper handing out a fixed address would refuse
// the second call in any test that needs two submissions — for a reason no such
// test is about.
func (f fixture) creditedSubmission(t *testing.T) uuid.UUID {
	t.Helper()
	result, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/"+uuid.NewString())
	require.NoError(t, err)
	return result.SubmissionID
}

func (f fixture) deletedAt(t *testing.T, id uuid.UUID) (deleted bool, by *uuid.UUID) {
	t.Helper()
	var at *string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT deleted_at::text, deleted_by FROM story_submissions WHERE id = $1`, id).Scan(&at, &by))
	return at != nil, by
}

func TestRemovingASubmissionTakesExactlyItsPointsBack(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	submission := f.creditedSubmission(t)

	result, err := f.svc.ReverseStorySubmission(context.Background(), &f.eventID, f.cashier, submission)
	require.NoError(t, err)

	assert.Equal(t, submission, result.SubmissionID)
	assert.True(t, result.Delta.Equal(decimal.RequireFromString("-100")))

	// The reversal NAMES its author and the credit it answers.
	var createdBy *uuid.UUID
	var reverses *uuid.UUID
	var delta decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		SELECT created_by, reverses_ledger_entry_id, delta FROM visitor_point_ledger WHERE id = $1`,
		result.ReversalEntryID).Scan(&createdBy, &reverses, &delta))
	require.NotNil(t, createdBy)
	assert.Equal(t, f.cashier, *createdBy)
	require.NotNil(t, reverses)
	assert.True(t, delta.Equal(decimal.RequireFromString("-100")))

	// The credit it names is the submission's own.
	var creditID uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT id FROM visitor_point_ledger WHERE story_submission_id = $1`, submission).Scan(&creditID))
	assert.Equal(t, creditID, *reverses)

	// The visitor's total is back where it started, and the submission is gone
	// from the list while its row remains.
	standing := f.standing(t, f.email)
	assert.True(t, standing.Points.IsZero(), "the points were not taken back")
	deleted, by := f.deletedAt(t, submission)
	assert.True(t, deleted)
	require.NotNil(t, by)
	assert.Equal(t, f.cashier, *by)
}

func TestARemovalSucceedsEvenWhenItTakesTheTotalBelowZero(t *testing.T) {
	// FR-069: the claim was not valid, and leaving part of it credited would be
	// a partial refusal nobody asked for.
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	submission := f.creditedSubmission(t)
	f.creditAt(t, f.email, "-60", at(2)) // spent elsewhere

	_, err := f.svc.ReverseStorySubmission(context.Background(), &f.eventID, f.cashier, submission)
	require.NoError(t, err)

	var balance decimal.Decimal
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT balance FROM visitor_point_balances WHERE event_id = $1 AND email = $2`,
		f.eventID, f.email).Scan(&balance))
	assert.True(t, balance.IsNegative(), "want a negative balance, got %s", balance)
}

func TestTwoSimultaneousRemovalsTakeThePointsBackOnce(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	submission := f.creditedSubmission(t)

	var wg sync.WaitGroup
	results := make([]error, 2)
	for i := range results {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, results[i] = f.svc.ReverseStorySubmission(
				context.Background(), &f.eventID, f.cashier, submission)
		}(i)
	}
	wg.Wait()

	succeeded := 0
	for _, err := range results {
		if err == nil {
			succeeded++
			continue
		}
		// Either answer is honest: the index refused the second reversal, or
		// the lock made it find nothing left to remove.
		var appErr *apperr.Error
		require.ErrorAs(t, err, &appErr)
		assert.Contains(t,
			[]string{apperr.CodeSubmissionAlreadyReversed, apperr.CodeNotFound}, appErr.Code)
	}
	assert.Equal(t, 1, succeeded, "a submission was removed twice")

	var reversals int
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		SELECT count(*) FROM visitor_point_ledger
		 WHERE event_id = $1 AND reverses_ledger_entry_id IS NOT NULL`, f.eventID).Scan(&reversals))
	assert.Equal(t, 1, reversals)
}

func TestRemovingASubmissionTwiceSaysTheFirstOneWorked(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	submission := f.creditedSubmission(t)
	_, err := f.svc.ReverseStorySubmission(context.Background(), &f.eventID, f.cashier, submission)
	require.NoError(t, err)

	_, err = f.svc.ReverseStorySubmission(context.Background(), &f.eventID, f.cashier, submission)

	// NOT FOUND rather than "already reversed": it has left the list, which is
	// the same answer any deleted submission gives.
	requireStoryRefusal(t, err, apperr.CodeNotFound)
}

func TestAnAdminCannotRemoveAnotherEventsSubmission(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	submission := f.creditedSubmission(t)
	elsewhere := uuid.New()

	_, err := f.svc.ReverseStorySubmission(context.Background(), &elsewhere, f.cashier, submission)

	// The SCOPE is in the statement, so another event's id finds nothing —
	// rather than finding it and being refused afterwards.
	requireStoryRefusal(t, err, apperr.CodeNotFound)
	deleted, _ := f.deletedAt(t, submission)
	assert.False(t, deleted)
}

func TestASuperAdminMayRemoveWithoutNamingTheEvent(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	submission := f.creditedSubmission(t)

	_, err := f.svc.ReverseStorySubmission(context.Background(), nil, f.cashier, submission)

	require.NoError(t, err)
}

func TestARemovalDoesNotGiveTheDaysAllowanceBack(t *testing.T) {
	// FR-060: otherwise a visitor whose claim was removed simply submits
	// another, and the day's cap means nothing.
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	submission := f.creditedSubmission(t)
	spent := f.allowanceUsed(t)

	_, err := f.svc.ReverseStorySubmission(context.Background(), &f.eventID, f.cashier, submission)
	require.NoError(t, err)

	assert.Equal(t, spent, f.allowanceUsed(t))
}

func TestARemovedSubmissionLeavesTheListAndKeepsItsHistory(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	first := f.creditedSubmission(t)
	_ = f.creditedSubmission(t)

	_, err := f.svc.ReverseStorySubmission(context.Background(), &f.eventID, f.cashier, first)
	require.NoError(t, err)

	rows, total, err := f.svc.ListStorySubmissions(context.Background(), points.StorySubmissionFilter{
		EventID: &f.eventID, Limit: 20,
	})
	require.NoError(t, err)
	assert.EqualValues(t, 1, total)
	require.Len(t, rows, 1)
	assert.NotEqual(t, first, rows[0].ID)

	// Both entries survive in the ledger: the credit and the answer to it.
	var entries int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM visitor_point_ledger WHERE event_id = $1`, f.eventID).Scan(&entries))
	assert.Equal(t, 3, entries, "want two credits and one reversal")
}
