package points_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// The Instagram Story mission, against a real database (spec 029 FR-047–FR-063,
// research R12).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT IS UNDER TEST IS THE ORDER OF THE REFUSALS AND WHAT SURVIVES ONE.
//
// Nothing verifies the story itself (FR-050), so the value of this flow is
// entirely in its bounds: the visitor is told the first thing that is actually
// true of them, and a refusal leaves NOTHING behind — no spent allowance, no
// claimed proof, no ledger entry. Both halves are database behaviour, which is
// why none of this is stubbed.
// ─────────────────────────────────────────────────────────────────────────────

// stubProofs mints credentials the way the real store does — a key under
// `visitor/<event>/…` (spec 032 FR-025) — without a network. The KEY SHAPE
// matters: the claim query matches on that folder, so a stub with a different
// one would pass a test the product fails. It builds the key with the real
// objectstore.ObjectKey for exactly that reason.
type stubProofs struct{ disabled bool }

func (s stubProofs) MintUpload(_ context.Context, spec objectstore.UploadSpec) (objectstore.UploadCredential, error) {
	if s.disabled {
		return objectstore.UploadCredential{}, objectstore.ErrDisabled
	}
	key, err := objectstore.ObjectKey(spec, time.Now())
	if err != nil {
		return objectstore.UploadCredential{}, err
	}
	return objectstore.UploadCredential{
		Key: key, URL: "https://objectstore.invalid/bucket",
		Fields: map[string]string{"key": key}, ExpiresAt: time.Now().Add(10 * time.Minute),
	}, nil
}

func (stubProofs) PresignRead(context.Context, string, time.Duration) (string, error) {
	return "https://objectstore.invalid/read", nil
}

func (stubProofs) Remove(context.Context, ...string) error { return nil }

func (stubProofs) ReadPrefix(context.Context, string, int) ([]byte, error) { return nil, nil }

func (s stubProofs) Ping(context.Context) error {
	if s.disabled {
		return objectstore.ErrDisabled
	}
	return nil
}

func (s stubProofs) Enabled() bool { return !s.disabled }

func (f fixture) withStore(t *testing.T, disabled bool) fixture {
	t.Helper()
	f.svc.WithProofs(stubProofs{disabled: disabled})
	return f
}

// mintProofs asks for the three credentials a visitor's browser would.
func (f fixture) mintProofs(t *testing.T, email string) []points.StoryCredential {
	t.Helper()
	credentials, err := f.svc.MintStoryUploads(context.Background(), f.eventID, email,
		[]points.StoryProofRole{points.RoleFollowEvent, points.RoleFollowPlatform, points.RoleStory},
		"image/jpeg")
	require.NoError(t, err)
	require.Len(t, credentials, 3)
	return credentials
}

func proofsOf(credentials []points.StoryCredential) []points.StoryProof {
	proofs := make([]points.StoryProof, 0, len(credentials))
	for _, credential := range credentials {
		proofs = append(proofs, points.StoryProof{Role: credential.Role, UploadID: credential.UploadID})
	}
	return proofs
}

// submitStory mints three proofs and claims the mission with them.
func (f fixture) submitStory(t *testing.T, link string) (points.StorySubmissionResult, error) {
	t.Helper()
	credentials := f.mintProofs(t, f.email)
	return f.svc.SubmitStory(context.Background(), f.eventID, f.email, points.SubmitStoryRequest{
		Link: link, Proofs: proofsOf(credentials),
	})
}

func (f fixture) storySettings(t *testing.T, award string, limit int) {
	t.Helper()
	_, err := f.pool.Exec(context.Background(), `
		UPDATE event_point_settings
		   SET social_points_per_upload = $2, social_upload_limit = $3
		 WHERE event_id = $1`, f.eventID, award, limit)
	require.NoError(t, err)
}

func (f fixture) allowanceUsed(t *testing.T) int {
	t.Helper()
	var used int
	err := f.pool.QueryRow(context.Background(),
		`SELECT COALESCE(SUM(used), 0) FROM visitor_story_allowance WHERE event_id = $1`,
		f.eventID).Scan(&used)
	require.NoError(t, err)
	return used
}

func (f fixture) storyEntries(t *testing.T) int {
	t.Helper()
	var n int
	err := f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM visitor_point_ledger WHERE event_id = $1 AND source = 'VISITOR_SUBMISSION'`,
		f.eventID).Scan(&n)
	require.NoError(t, err)
	return n
}

func requireStoryRefusal(t *testing.T, err error, code string) {
	t.Helper()
	require.Error(t, err)
	var appErr *apperr.Error
	require.True(t, errors.As(err, &appErr), "expected an apperr, got %v", err)
	assert.Equal(t, code, appErr.Code)
}

func TestAClaimedMissionCreditsTheConfiguredAwardWithNoStaffAuthor(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)

	result, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/324")
	require.NoError(t, err)

	assert.True(t, result.PointsAwarded.Equal(decimal.RequireFromString("100")))
	assert.True(t, result.Points.Equal(decimal.RequireFromString("100")))

	var createdBy *uuid.UUID
	var submissionID uuid.UUID
	require.NoError(t, f.pool.QueryRow(context.Background(), `
		SELECT created_by, story_submission_id FROM visitor_point_ledger
		 WHERE event_id = $1 AND source = 'VISITOR_SUBMISSION'`, f.eventID).Scan(&createdBy, &submissionID))
	assert.Nil(t, createdBy, "a visitor's own claim must not be attributed to staff")
	assert.Equal(t, result.SubmissionID, submissionID)

	// The three proofs are attached to the submission, and no longer orphans.
	var claimed int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM uploads WHERE ref_id = $1`, result.SubmissionID).Scan(&claimed))
	assert.Equal(t, 3, claimed)
}

func TestTheAwardIsTheSettingAtSubmissionAndDoesNotFollowLaterChanges(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	first, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/award-first")
	require.NoError(t, err)

	f.storySettings(t, "250", 5)
	second, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/award-second")
	require.NoError(t, err)

	assert.True(t, first.PointsAwarded.Equal(decimal.RequireFromString("100")))
	assert.True(t, second.PointsAwarded.Equal(decimal.RequireFromString("250")))
	// The recorded award is the submission's own, so a later settings change
	// cannot rewrite what a visitor was told they earned.
	var stored []decimal.Decimal
	rows, err := f.pool.Query(context.Background(),
		`SELECT points_awarded FROM story_submissions WHERE event_id = $1 ORDER BY submitted_at`, f.eventID)
	require.NoError(t, err)
	defer rows.Close()
	for rows.Next() {
		var award decimal.Decimal
		require.NoError(t, rows.Scan(&award))
		stored = append(stored, award)
	}
	require.Len(t, stored, 2)
	assert.Equal(t, "100", stored[0].String())
	assert.Equal(t, "250", stored[1].String())
}

func TestTheDailyLimitRefusesTheClaimAfterIt(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 2)

	// All three sets minted FIRST, while the allowance still permits it: the
	// minting pre-check refuses a visitor who is already at the limit (R25), so
	// minting the third afterwards would never reach the submission this test
	// is about.
	third := f.mintProofs(t, f.email)
	_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/limit-1")
	require.NoError(t, err)
	_, err = f.submitStory(t, "https://instagram.com/stories/manjo.expo/limit-2")
	require.NoError(t, err)

	_, err = f.svc.SubmitStory(context.Background(), f.eventID, f.email, points.SubmitStoryRequest{
		// A link of its own, so what refuses this third claim is the ALLOWANCE
		// and not the duplicate rule or a missing address.
		Link: "https://instagram.com/stories/manjo.expo/limit-3", Proofs: proofsOf(third),
	})

	requireStoryRefusal(t, err, apperr.CodeStoryDailyLimitReached)
	assert.Equal(t, 2, f.storyEntries(t))
}

func TestSubmissionsSwitchedOffRefuseBeforeAnythingIsSpent(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	credentials := f.mintProofs(t, f.email)
	f.storySettings(t, "100", 0)

	_, err := f.svc.SubmitStory(context.Background(), f.eventID, f.email, points.SubmitStoryRequest{
		Link: "https://instagram.com/stories/manjo.expo/switched-off", Proofs: proofsOf(credentials),
	})

	requireStoryRefusal(t, err, apperr.CodeStorySubmissionsOff)
	assert.Equal(t, 0, f.allowanceUsed(t))
}

func TestADuplicateStoryIsRefusedAndCostsNoAllowance(t *testing.T) {
	// FR-059: a refusal found AFTER the allowance was claimed must roll the
	// claim back, or a visitor loses a day's allowance to somebody else's link.
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	link := "https://instagram.com/stories/manjo.expo/324"
	_, err := f.submitStory(t, link)
	require.NoError(t, err)
	spent := f.allowanceUsed(t)

	_, err = f.submitStory(t, link+"?igsh=another-share")

	requireStoryRefusal(t, err, apperr.CodeStoryAlreadySubmitted)
	assert.Equal(t, spent, f.allowanceUsed(t), "a refused submission spent an allowance")
	assert.Equal(t, 1, f.storyEntries(t))
}

func TestAClaimNamingNoStoryIsRefusedBeforeAnythingIsWritten(t *testing.T) {
	// ───────────────────────────────────────────────────────────────────────
	// THE LINK IS REQUIRED (FR-045, tightened 2026-09-22).
	//
	// It was optional, and that is what made the duplicate rule skippable: the
	// unique index in section G compares a link key, so a claim carrying no
	// link has no key and collides with nothing. A visitor could post one story
	// and spend their whole daily allowance on it by leaving the box empty.
	//
	// Asserted with the ALLOWANCE and the ledger, not only the code: this
	// refusal happens before the transaction opens, so "nothing was written"
	// is the property that keeps it there. A version that checked the link
	// inside the transaction would still return this code while having already
	// spent the allowance.
	// ───────────────────────────────────────────────────────────────────────
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)

	_, err := f.submitStory(t, "")

	requireStoryRefusal(t, err, apperr.CodeValidation)
	assert.Contains(t, err.Error(), "Please enter your story link.")
	assert.Equal(t, 0, f.allowanceUsed(t))
	assert.Equal(t, 0, f.storyEntries(t))
}

// Whitespace is not a link either — a box holding a space is an empty box.
func TestAClaimNamingOnlySpaceIsRefusedAsMissing(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)

	_, err := f.submitStory(t, "   ")

	requireStoryRefusal(t, err, apperr.CodeValidation)
	assert.Contains(t, err.Error(), "Please enter your story link.")
	assert.Equal(t, 0, f.storyEntries(t))
}

func TestAnInvalidLinkIsRefusedBeforeAnythingIsWritten(t *testing.T) {
	// TEXT, not another host: since 2026-09-16 a link on any host is accepted
	// (FR-045), so the refusal this pins is "that is not an address at all" —
	// and what it really asserts is that a refused claim writes NOTHING.
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)

	_, err := f.submitStory(t, "not a link")

	requireStoryRefusal(t, err, apperr.CodeValidation)
	assert.Equal(t, 0, f.allowanceUsed(t))
	assert.Equal(t, 0, f.storyEntries(t))
}

func TestProofsBelongingToSomebodyElseCannotBeClaimed(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	// Minted for the fixture's visitor; claimed by another address.
	credentials := f.mintProofs(t, f.email)

	_, err := f.svc.SubmitStory(context.Background(), f.eventID, "someone.else@example.com",
		points.SubmitStoryRequest{
			Link:   "https://instagram.com/stories/manjo.expo/someone-else",
			Proofs: proofsOf(credentials),
		})

	// The other address holds no ticket here, so it never reaches the proofs —
	// which is the first true thing about them.
	requireStoryRefusal(t, err, apperr.CodeVisitorNotRegistered)
	assert.Equal(t, 0, f.storyEntries(t))
}

func TestAClaimWithTooFewProofsIsRefusedWhole(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	credentials := f.mintProofs(t, f.email)

	_, err := f.svc.SubmitStory(context.Background(), f.eventID, f.email, points.SubmitStoryRequest{
		Link: "https://instagram.com/stories/manjo.expo/too-few", Proofs: proofsOf(credentials)[:2],
	})

	requireStoryRefusal(t, err, apperr.CodeStoryProofMissing)
	assert.Equal(t, 0, f.storyEntries(t))
	assert.Equal(t, 0, f.allowanceUsed(t), "a refused submission spent an allowance")
}

func TestAProofCannotBeClaimedTwice(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	credentials := f.mintProofs(t, f.email)
	_, err := f.svc.SubmitStory(context.Background(), f.eventID, f.email, points.SubmitStoryRequest{
		Link: "https://instagram.com/stories/manjo.expo/reclaim-first", Proofs: proofsOf(credentials),
	})
	require.NoError(t, err)

	// A DIFFERENT link, so the second claim is refused for reusing the PROOFS
	// rather than for naming a story that has already been submitted.
	_, err = f.svc.SubmitStory(context.Background(), f.eventID, f.email, points.SubmitStoryRequest{
		Link: "https://instagram.com/stories/manjo.expo/reclaim-second", Proofs: proofsOf(credentials),
	})

	requireStoryRefusal(t, err, apperr.CodeStoryProofMissing)
	assert.Equal(t, 1, f.storyEntries(t))
}

func TestWithTheStoreDisabledTheBoardStillWorksAndUploadsSayWhy(t *testing.T) {
	// FR-054: the store is optional, and the surfaces that do not need it must
	// not fail with it.
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, true)
	f.storySettings(t, "100", 5)

	_, err := f.svc.MintStoryUploads(context.Background(), f.eventID, f.email,
		[]points.StoryProofRole{points.RoleFollowEvent, points.RoleFollowPlatform, points.RoleStory},
		"image/jpeg")
	requireStoryRefusal(t, err, apperr.CodeObjectStoreUnavailable)

	board, err := f.svc.PublicBoard(context.Background(), f.eventID)
	require.NoError(t, err)
	assert.NotNil(t, board.Entries)

	_, err = f.svc.Identify(context.Background(), f.eventID, f.email)
	require.NoError(t, err)
}

func TestMintingRefusesAVisitorWhoCannotClaimBeforeTheyUpload(t *testing.T) {
	// Research R25: three photographs over a venue's signal, and then a
	// refusal, is the outcome this pre-check exists to prevent.
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 1)
	_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/store-off")
	require.NoError(t, err)

	_, err = f.svc.MintStoryUploads(context.Background(), f.eventID, f.email,
		[]points.StoryProofRole{points.RoleFollowEvent, points.RoleFollowPlatform, points.RoleStory},
		"image/jpeg")

	requireStoryRefusal(t, err, apperr.CodeStoryDailyLimitReached)
}

func TestMintingRefusesAnIncompleteRoleSet(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)

	for name, roles := range map[string][]points.StoryProofRole{
		"one missing": {points.RoleFollowEvent, points.RoleFollowPlatform},
		"one twice":   {points.RoleFollowEvent, points.RoleFollowEvent, points.RoleStory},
		"unknown":     {points.RoleFollowEvent, points.RoleFollowPlatform, points.StoryProofRole("selfie")},
	} {
		t.Run(name, func(t *testing.T) {
			_, err := f.svc.MintStoryUploads(context.Background(), f.eventID, f.email, roles, "image/jpeg")

			requireStoryRefusal(t, err, apperr.CodeStoryProofMissing)
		})
	}
}

func TestTheStoryCreditIsCountedByTheBoardAndTheStanding(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)

	_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/counted")
	require.NoError(t, err)

	standing := f.standing(t, f.email)
	assert.True(t, standing.Points.Equal(decimal.RequireFromString("100")))
	require.NotNil(t, standing.Rank)
	assert.Equal(t, 1, *standing.Rank)
}

// relayer rewrites a visitor's minted proofs onto the pre-spec-032 layout,
// stories/<event>/YYYY/MM/DD/<file>, the shape a credential minted by the
// previous release still names when it is claimed after a deploy. Arranged in
// SQL because nothing in this release mints that shape any more.
func (f fixture) relayer(t *testing.T, credentials []points.StoryCredential, eventID uuid.UUID) {
	t.Helper()
	for _, c := range credentials {
		_, err := f.pool.Exec(context.Background(), `
			UPDATE uploads
			   SET object_key = 'stories/' || $2::text || '/2026/09/24/' || regexp_replace(object_key, '^.*/', '')
			 WHERE id = $1`, c.UploadID, eventID)
		require.NoError(t, err)
	}
}

// Spec 032: a proof minted by the previous release, still under the legacy
// stories/ folder, is claimed exactly as before. The move (cmd/objectmove) only
// carries files that are already claimed, so this is the window it cannot cover.
func TestAProofUnderTheLegacyFolderCanStillBeClaimed(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	credentials := f.mintProofs(t, f.email)
	f.relayer(t, credentials, f.eventID)

	result, err := f.svc.SubmitStory(context.Background(), f.eventID, f.email, points.SubmitStoryRequest{
		Link: "https://instagram.com/stories/manjo.expo/legacy", Proofs: proofsOf(credentials),
	})

	require.NoError(t, err)
	assert.True(t, result.PointsAwarded.Equal(decimal.RequireFromString("100")))
}

// The legacy clause still checks the EVENT: a legacy key naming another event is
// refused, exactly as a new one would be.
func TestALegacyProofForAnotherEventIsRefused(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	credentials := f.mintProofs(t, f.email)
	f.relayer(t, credentials, uuid.New())

	_, err := f.svc.SubmitStory(context.Background(), f.eventID, f.email, points.SubmitStoryRequest{
		Link: "https://instagram.com/stories/manjo.expo/legacy-elsewhere", Proofs: proofsOf(credentials),
	})

	requireStoryRefusal(t, err, apperr.CodeStoryProofMissing)
	assert.Equal(t, 0, f.storyEntries(t))
}
