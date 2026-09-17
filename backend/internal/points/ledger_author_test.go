package points_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

// Principle XI's attribution rule, made structural by migration 000053 (spec 029
// research R13). These go around the service on purpose: the service would never
// build the wrong shape, and what is under test is that the DATABASE refuses it
// when something else does.

// storySubmission seeds a submission row for a ledger entry to name. Direct SQL
// is the fixture here, not the subject — the credit path is what is exercised.
func (f fixture) storySubmission(t *testing.T) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		INSERT INTO story_submissions (event_id, email, points_awarded, jakarta_day)
		VALUES ($1, $2, 100, CURRENT_DATE) RETURNING id`,
		f.eventID, f.email).Scan(&id))
	return id
}

func requireConstraint(t *testing.T, err error, constraint string) {
	t.Helper()
	require.Error(t, err, "the database accepted an entry %s exists to refuse", constraint)
	var pgErr *pgconn.PgError
	require.True(t, errors.As(err, &pgErr), "expected a database refusal, got %v", err)
	assert.Equal(t, constraint, pgErr.ConstraintName)
}

func TestAVisitorSubmissionMayNotNameAStaffAuthor(t *testing.T) {
	f := newFixture(t, &noRanking{})
	submission := f.storySubmission(t)

	_, err := f.repo.Credit(context.Background(), points.Entry{
		EventID:           f.eventID,
		Email:             f.email,
		Source:            points.SourceVisitorSubmission,
		Delta:             decimal.RequireFromString("100"),
		CreatedBy:         &f.cashier,
		StorySubmissionID: &submission,
	}, "")

	requireConstraint(t, err, "visitor_point_ledger_author")
}

func TestAStaffSourceMustNameItsAuthor(t *testing.T) {
	f := newFixture(t, &noRanking{})

	_, err := f.repo.Credit(context.Background(), points.Entry{
		EventID: f.eventID,
		Email:   f.email,
		Source:  points.SourceAdminAdjustment,
		Delta:   decimal.RequireFromString("5"),
		Reason:  "an adjustment nobody made",
	}, "")

	requireConstraint(t, err, "visitor_point_ledger_author")
}

func TestAVisitorSubmissionMustNameItsSubmission(t *testing.T) {
	f := newFixture(t, &noRanking{})

	_, err := f.repo.Credit(context.Background(), points.Entry{
		EventID: f.eventID,
		Email:   f.email,
		Source:  points.SourceVisitorSubmission,
		Delta:   decimal.RequireFromString("100"),
	}, "")

	requireConstraint(t, err, "visitor_point_ledger_source_scope")
}

func TestAnAdjustmentMayNotCarryASubmission(t *testing.T) {
	f := newFixture(t, &noRanking{})
	submission := f.storySubmission(t)

	_, err := f.repo.Credit(context.Background(), points.Entry{
		EventID:           f.eventID,
		Email:             f.email,
		Source:            points.SourceAdminAdjustment,
		Delta:             decimal.RequireFromString("-100"),
		CreatedBy:         &f.cashier,
		StorySubmissionID: &submission,
		Reason:            "a reversal that claims to be the submission itself",
	}, "")

	requireConstraint(t, err, "visitor_point_ledger_source_scope")
}

func TestAWellFormedVisitorSubmissionIsRecordedWithNoStaffAuthor(t *testing.T) {
	f := newFixture(t, &noRanking{})
	submission := f.storySubmission(t)

	entry, err := f.repo.Credit(context.Background(), points.Entry{
		EventID:           f.eventID,
		Email:             f.email,
		Source:            points.SourceVisitorSubmission,
		Delta:             decimal.RequireFromString("100"),
		StorySubmissionID: &submission,
	}, "")
	require.NoError(t, err)

	var createdBy *uuid.UUID
	var namedSubmission uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT created_by, story_submission_id FROM visitor_point_ledger WHERE id = $1`,
		entry.ID).Scan(&createdBy, &namedSubmission))
	assert.Nil(t, createdBy, "a visitor's entry must not be attributed to a member of staff")
	assert.Equal(t, submission, namedSubmission)
}
