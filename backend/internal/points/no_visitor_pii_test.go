package points_test

import (
	"bytes"
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

/*
FR-074: the visitor surface says WHAT happened and never WHO it happened to.

────────────────────────────────────────────────────────────────────────────────
WHY THIS IS A TEST AND NOT A CODE REVIEW.

Every record here is one `slog` call, and adding "email", "username" or
"story_link" to one is the sort of edit that compiles, passes every other test,
and looks helpful in review — it is exactly what somebody debugging a refusal
reaches for at 2am. A visitor's address in a log is copied to wherever logs ship
and read by anyone with a dashboard, which is precisely the disclosure
Principle XII's accepted risk does NOT extend to.

The other half is that the record must EXIST. A surface that logs nothing leaks
nothing and also tells an operator nothing about an unverified point source, so
each flow below asserts its own outcome line is emitted.
────────────────────────────────────────────────────────────────────────────────

The username change, the reversal and the prefix re-issue join this file with
their own code, in User Stories 4, 5 and 6.
*/

// A deliberately distinctive visitor, so a substring match cannot hit a uuid, a
// timestamp or a points figure by accident.
const (
	pryingEmail = "ada@example.com" // the fixture's own holder
	pryingLink  = "https://instagram.com/stories/manjo.expo/9876543210987654321"
)

// newVisitorLoggingFixture is a fixture whose service logs into `into` and
// carries everything the visitor surface needs.
func newVisitorLoggingFixture(t *testing.T, into *bytes.Buffer) fixture {
	t.Helper()
	f := newFixtureLogging(t, into)
	f = f.withPublishedEvent().withStore(t, false)
	return f
}

func TestIdentificationSaysThatItHappenedAndNotToWhom(t *testing.T) {
	var emitted bytes.Buffer
	f := newVisitorLoggingFixture(t, &emitted)

	_, err := f.svc.Identify(context.Background(), f.eventID, pryingEmail)
	require.NoError(t, err)

	logs := emitted.String()
	assert.Contains(t, logs, "visitor.identify", "identification emitted no record at all")
	assert.Contains(t, logs, "accepted")
	assert.NotContains(t, logs, pryingEmail, "a visitor's address reached a log (FR-074)")
}

func TestARefusedIdentificationNamesTheReasonAndNotTheAddress(t *testing.T) {
	var emitted bytes.Buffer
	f := newVisitorLoggingFixture(t, &emitted)

	_, err := f.svc.Identify(context.Background(), f.eventID, "stranger@example.com")
	require.Error(t, err)

	logs := emitted.String()
	assert.Contains(t, logs, "VISITOR_NOT_REGISTERED")
	assert.NotContains(t, logs, "stranger@example.com")
}

func TestACreditedSubmissionLogsItsOutcomeAndNoIdentifier(t *testing.T) {
	var emitted bytes.Buffer
	f := newVisitorLoggingFixture(t, &emitted)
	f.storySettings(t, "100", 5)

	_, err := f.submitStory(t, pryingLink)
	require.NoError(t, err)

	logs := emitted.String()
	assert.Contains(t, logs, "visitor.story.submit")
	assert.Contains(t, logs, "credited")
	assert.NotContains(t, logs, pryingEmail, "a visitor's address reached a log")
	assert.NotContains(t, logs, pryingLink, "a story link reached a log")
	// The path alone is enough to identify the story, so the fragment is
	// checked as well as the whole address.
	assert.NotContains(t, logs, "9876543210987654321")
}

func TestEveryRefusedSubmissionLogsItsCodeAndNoIdentifier(t *testing.T) {
	var emitted bytes.Buffer
	f := newVisitorLoggingFixture(t, &emitted)
	f.storySettings(t, "100", 1)
	spare := f.mintSets(t, 1)[0]
	_, err := f.submitStory(t, pryingLink)
	require.NoError(t, err)
	emitted.Reset()

	// The limit, and then a duplicate link under a fresh allowance.
	_, err = f.svc.SubmitStory(context.Background(), f.eventID, pryingEmail,
		points.SubmitStoryRequest{
			Link:   "https://instagram.com/stories/prying/limit",
			Proofs: spare,
		})
	require.Error(t, err)

	f.storySettings(t, "100", 5)
	duplicate := f.mintSets(t, 1)[0]
	_, err = f.svc.SubmitStory(context.Background(), f.eventID, pryingEmail,
		points.SubmitStoryRequest{Link: pryingLink, Proofs: duplicate})
	require.Error(t, err)

	logs := emitted.String()
	assert.Contains(t, logs, "STORY_DAILY_LIMIT_REACHED")
	assert.Contains(t, logs, "STORY_ALREADY_SUBMITTED")
	assert.NotContains(t, logs, pryingEmail)
	assert.NotContains(t, logs, pryingLink)
	assert.NotContains(t, logs, "9876543210987654321")
}

func TestMintingCredentialsLogsWithoutNamingTheVisitor(t *testing.T) {
	var emitted bytes.Buffer
	f := newVisitorLoggingFixture(t, &emitted)
	f.storySettings(t, "100", 5)

	_, err := f.svc.MintStoryUploads(context.Background(), f.eventID, pryingEmail,
		[]points.StoryProofRole{points.RoleFollowEvent, points.RoleFollowPlatform, points.RoleStory},
		"image/jpeg")
	require.NoError(t, err)

	logs := emitted.String()
	assert.Contains(t, logs, "visitor.story.credentials")
	assert.NotContains(t, logs, pryingEmail)
}

func TestSavingAUsernameLogsWithoutTheNameOrTheAddress(t *testing.T) {
	// The NAME is the tempting one to log — it is what changed, and it is
	// public on the board. It is still a visitor's own choice attached to an
	// address in the same record, which is the join FR-074 refuses to make.
	var emitted bytes.Buffer
	f := newVisitorLoggingFixture(t, &emitted)

	_, err := f.svc.SetUsername(context.Background(), f.eventID, pryingEmail, "Arjuna")
	require.NoError(t, err)

	logs := emitted.String()
	assert.Contains(t, logs, "visitor.username")
	assert.Contains(t, logs, "saved")
	assert.NotContains(t, logs, pryingEmail)
	assert.NotContains(t, logs, "Arjuna")
}

func TestARefusedUsernameLogsItsCodeAndNothingElse(t *testing.T) {
	var emitted bytes.Buffer
	f := newVisitorLoggingFixture(t, &emitted)
	_, err := f.svc.SetUsername(context.Background(), f.eventID, pryingEmail, "Arjuna")
	require.NoError(t, err)
	emitted.Reset()

	_, err = f.svc.SetUsername(context.Background(), f.eventID, pryingEmail, "JAVER_00000042")
	require.Error(t, err)

	logs := emitted.String()
	assert.Contains(t, logs, "VALIDATION_ERROR")
	assert.NotContains(t, logs, pryingEmail)
	assert.NotContains(t, logs, "JAVER_00000042")
}

func TestARemovalLogsTheSubmissionAndNotTheVisitor(t *testing.T) {
	// The submission id identifies a RECORD, not a person, so it may be logged —
	// and it is what a member of staff needs to trace a removal afterwards.
	var emitted bytes.Buffer
	f := newVisitorLoggingFixture(t, &emitted)
	f.storySettings(t, "100", 5)
	result, err := f.submitStory(t, pryingLink)
	require.NoError(t, err)
	emitted.Reset()

	_, err = f.svc.ReverseStorySubmission(context.Background(), &f.eventID, f.cashier, result.SubmissionID)
	require.NoError(t, err)

	logs := emitted.String()
	assert.Contains(t, logs, "admin.story.reverse")
	assert.Contains(t, logs, "reversed")
	assert.Contains(t, logs, result.SubmissionID.String())
	assert.NotContains(t, logs, pryingEmail)
	assert.NotContains(t, logs, pryingLink)
}
