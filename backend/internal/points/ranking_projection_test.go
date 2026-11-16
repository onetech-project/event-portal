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
)

/*
Every movement reaches the ranking a board is reading (FR-132).

────────────────────────────────────────────────────────────────────────────────
FOUND 2026-09-17, AND THE SHAPE OF THE BUG IS THE SHAPE OF THESE TESTS.

Reading a board materialises the ranking of the duration it is read under, and
from then on Apply is the only thing that keeps that ranking current. Every
credit was applied to the ALL-TIME ranking and nothing else — so the moment an
admin saved "Set Event Time", the board served whatever it had last built and
ignored every sale, award, claim and adjustment until the TTL lapsed. The ledger
had all of them; the console and the open board showed none.

So this asserts at the port, for EVERY path that writes the ledger: which
rankings the entry was applied to. Filing each call under its own key is the
cache's business and `pkg/cache` tests it; deciding which rankings an entry
belongs to is this domain's, and a path that forgets the duration is exactly
the regression to catch.
────────────────────────────────────────────────────────────────────────────────
*/

// applied is one Apply call, as the port received it.
type applied struct {
	from, to *time.Time
	email    string
	delta    decimal.Decimal
}

// dropped is one Drop call.
type dropped struct{ from, to *time.Time }

// admitted is one Admit call.
type admitted struct {
	from, to *time.Time
	email    string
	at       time.Time
}

// recordingRanking remembers what reached the port. Its reads are the disabled
// cache's, so every leaderboard read still takes the ledger fallback.
type recordingRanking struct {
	noRanking
	applies []applied
	drops   []dropped
	admits  []admitted
	// failAdmit makes every Admit fail, which is what an unreachable cache does.
	failAdmit bool
}

func (r *recordingRanking) Admit(_ context.Context, _ uuid.UUID, from, to *time.Time, email string, at time.Time) error {
	r.admits = append(r.admits, admitted{from: from, to: to, email: email, at: at})
	if r.failAdmit {
		return errors.New("cache unreachable")
	}
	return nil
}

func (r *recordingRanking) Apply(_ context.Context, _ uuid.UUID, from, to *time.Time, email string, delta decimal.Decimal, _ interface{ UnixMicro() int64 }) error {
	r.applies = append(r.applies, applied{from: from, to: to, email: email, delta: delta})
	return nil
}

func (r *recordingRanking) Drop(_ context.Context, _ uuid.UUID, from, to *time.Time) error {
	r.drops = append(r.drops, dropped{from: from, to: to})
	return nil
}

// forget clears what the arrangement produced, so an assertion sees only the
// movement under test.
func (r *recordingRanking) forget() {
	r.applies, r.drops = nil, nil
}

// movements is every path that writes the ledger. Each arranges what it needs,
// calls forget, and then makes exactly one movement.
func movements() map[string]func(t *testing.T, f fixture, rec *recordingRanking) {
	ctx := context.Background()
	return map[string]func(t *testing.T, f fixture, rec *recordingRanking){
		"a tenant sale": func(t *testing.T, f fixture, rec *recordingRanking) {
			rec.forget()
			_, err := f.sale(t, "25000")
			require.NoError(t, err)
		},
		"a booth award": func(t *testing.T, f fixture, rec *recordingRanking) {
			booth := f.boothWithLimit(t, nil)
			rec.forget()
			_, err := f.award(t, booth)
			require.NoError(t, err)
		},
		"a story claim": func(t *testing.T, f fixture, rec *recordingRanking) {
			f.storySettings(t, "100", 5)
			rec.forget()
			_, err := f.submitStory(t, "https://instagram.com/stories/manjo.expo/ranking-1")
			require.NoError(t, err)
		},
		"an admin adjustment": func(t *testing.T, f fixture, rec *recordingRanking) {
			rec.forget()
			_, err := f.adjust(t, "15", "Arranged by a test")
			require.NoError(t, err)
		},
		"a voided sale": func(t *testing.T, f fixture, rec *recordingRanking) {
			_, err := f.sale(t, "25000")
			require.NoError(t, err)
			sale := onlySale(t, f)
			rec.forget()
			require.NoError(t, f.svc.VoidSale(ctx, points.VoidRequest{
				EventID: f.eventID, TenantID: f.tenantID, SaleID: sale.ID, Admin: f.cashier,
			}))
		},
		"a removed booth award": func(t *testing.T, f fixture, rec *recordingRanking) {
			booth := f.boothWithLimit(t, nil)
			_, err := f.award(t, booth)
			require.NoError(t, err)
			award := oneAward(t, f, booth)
			rec.forget()
			require.NoError(t, reverse(t, f, booth, award.ID))
		},
		"a removed story claim": func(t *testing.T, f fixture, rec *recordingRanking) {
			f.storySettings(t, "100", 5)
			submission := f.creditedSubmission(t)
			rec.forget()
			_, err := f.svc.ReverseStorySubmission(ctx, &f.eventID, f.cashier, submission)
			require.NoError(t, err)
		},
	}
}

func TestEveryMovementReachesTheRankingOfTheSetDuration(t *testing.T) {
	for name, move := range movements() {
		t.Run(name, func(t *testing.T) {
			rec := &recordingRanking{}
			f := newFixtureWithRanking(t, rec)
			f.setWindow(t, hoursFromNow(-1), hoursFromNow(24))
			settings, err := f.repo.Settings(context.Background(), f.eventID)
			require.NoError(t, err)

			move(t, f, rec)

			// Both rankings a board can be reading: the one for the duration that
			// is set, and the all-time one a cleared duration returns to.
			require.Len(t, rec.applies, 2, "applied to: %+v", rec.applies)
			var windowed, allTime int
			for _, call := range rec.applies {
				assert.Equal(t, points.CanonicalEmail(f.email), call.email)
				switch {
				case call.from == nil && call.to == nil:
					allTime++
				case call.from != nil && call.to != nil &&
					call.from.Equal(*settings.LeaderboardFrom) && call.to.Equal(*settings.LeaderboardTo):
					windowed++
				default:
					t.Errorf("applied to a ranking no board reads: from %v to %v", call.from, call.to)
				}
			}
			assert.Equal(t, 1, windowed, "never reached the ranking of the set duration")
			assert.Equal(t, 1, allTime, "never reached the all-time ranking")
		})
	}
}

func TestWithNoDurationSetAMovementIsAppliedOnce(t *testing.T) {
	// The all-time ranking IS the board's ranking when nothing is set. Applying
	// the "duration" as well would move the same key twice and count every
	// point double.
	for name, move := range movements() {
		t.Run(name, func(t *testing.T) {
			rec := &recordingRanking{}
			f := newFixtureWithRanking(t, rec)

			move(t, f, rec)

			require.Len(t, rec.applies, 1, "applied to: %+v", rec.applies)
			assert.Nil(t, rec.applies[0].from)
			assert.Nil(t, rec.applies[0].to)
		})
	}
}

func TestSettingADurationDiscardsWhatWasCachedForIt(t *testing.T) {
	// A duration can be set, changed, and set BACK. Movements made in between
	// reached the ranking that was set then, not this one — so a ranking cached
	// for it earlier is missing them, and serving it would hide those points
	// until the TTL lapsed. Discarding it makes the next read rebuild from the
	// ledger, which has everything.
	rec := &recordingRanking{}
	f := newFixtureWithRanking(t, rec)

	f.setWindow(t, hoursFromNow(-1), hoursFromNow(24))
	settings, err := f.repo.Settings(context.Background(), f.eventID)
	require.NoError(t, err)

	require.Len(t, rec.drops, 1)
	require.NotNil(t, rec.drops[0].from)
	require.NotNil(t, rec.drops[0].to)
	assert.True(t, rec.drops[0].from.Equal(*settings.LeaderboardFrom))
	assert.True(t, rec.drops[0].to.Equal(*settings.LeaderboardTo))
}

/*
────────────────────────────────────────────────────────────────────────────────
AN ADMISSION REACHES THE SAME RANKINGS A MOVEMENT DOES (spec 029 FR-008, FR-011).

It moves no points — Principle XI forbids gate admission to — but it adds a
member, and a member who reaches only the all-time ranking is missing from the
board of an event with a duration set. The same two-key rule as `project`, for
the same reason.
────────────────────────────────────────────────────────────────────────────────
*/

func TestAnAdmissionReachesTheAllTimeRankingOnceWhenNoDurationIsSet(t *testing.T) {
	rec := &recordingRanking{}
	f := newFixtureWithRanking(t, rec)
	at := time.Now().Add(-time.Minute).UTC()

	f.svc.RecordAdmission(context.Background(), f.eventID, " Newcomer@Example.com ", at)

	require.Len(t, rec.admits, 1, "admitted to: %+v", rec.admits)
	assert.Nil(t, rec.admits[0].from)
	assert.Nil(t, rec.admits[0].to)
	assert.Equal(t, "newcomer@example.com", rec.admits[0].email, "the key is canonical")
	assert.True(t, at.Equal(rec.admits[0].at))
	assert.Empty(t, rec.applies, "an admission moved points")
}

func TestAnAdmissionReachesTheRankingOfTheSetDuration(t *testing.T) {
	rec := &recordingRanking{}
	f := newFixtureWithRanking(t, rec)
	f.setWindow(t, hoursFromNow(-1), hoursFromNow(24))
	settings, err := f.repo.Settings(context.Background(), f.eventID)
	require.NoError(t, err)

	f.svc.RecordAdmission(context.Background(), f.eventID, "newcomer@example.com", time.Now())

	require.Len(t, rec.admits, 2, "admitted to: %+v", rec.admits)
	var windowed, allTime int
	for _, call := range rec.admits {
		switch {
		case call.from == nil && call.to == nil:
			allTime++
		case call.from != nil && call.to != nil &&
			call.from.Equal(*settings.LeaderboardFrom) && call.to.Equal(*settings.LeaderboardTo):
			windowed++
		default:
			t.Errorf("admitted to a ranking no board reads: from %v to %v", call.from, call.to)
		}
	}
	assert.Equal(t, 1, windowed)
	assert.Equal(t, 1, allTime)
}

func TestAnAdmissionWakesTheBoardsWithItsEmail(t *testing.T) {
	// FR-011: an open board shows the newcomer within the bound, and a visitor
	// watching learns their OWN entry moved from the email in the signal.
	rec := &recordingRanking{}
	f := newFixtureWithRanking(t, rec)
	changes := f.svc.Live().SubscribeChanges(f.eventID)
	defer changes.Close()

	f.svc.RecordAdmission(context.Background(), f.eventID, "newcomer@example.com", time.Now())

	select {
	case <-changes.C():
	case <-time.After(time.Second):
		t.Fatal("no board was woken by the admission")
	}
	emails, _ := changes.Drain()
	assert.Equal(t, []string{"newcomer@example.com"}, emails)
}

func TestAnAdmissionWithNoAddressReachesNoRanking(t *testing.T) {
	// FR-008 names an EMAIL. A holder with no address, or the placeholder key
	// their points would go to, is not put on the board by being admitted.
	rec := &recordingRanking{}
	f := newFixtureWithRanking(t, rec)

	f.svc.RecordAdmission(context.Background(), f.eventID, "   ", time.Now())
	f.svc.RecordAdmission(context.Background(), f.eventID,
		points.PlaceholderEmail(uuid.New()), time.Now())

	assert.Empty(t, rec.admits)
}

func TestAnUnreachableCacheNeverFailsAnAdmission(t *testing.T) {
	// The gate has already admitted the holder. A cache fault degrades the
	// board until a rebuild, and is reported — it is never the gate's problem,
	// and the boards are still woken so a ledger-backed read shows the newcomer.
	rec := &recordingRanking{failAdmit: true}
	f := newFixtureWithRanking(t, rec)
	changes := f.svc.Live().SubscribeChanges(f.eventID)
	defer changes.Close()

	assert.NotPanics(t, func() {
		f.svc.RecordAdmission(context.Background(), f.eventID, "newcomer@example.com", time.Now())
	})

	require.Len(t, rec.admits, 1)
	select {
	case <-changes.C():
	case <-time.After(time.Second):
		t.Fatal("a cache fault stopped the boards being woken")
	}
}

// newFixtureWithRanking is newFixture with the story mission's collaborators
// attached, so every movement above can run on one fixture.
func newFixtureWithRanking(t *testing.T, rec *recordingRanking) fixture {
	t.Helper()
	return newFixture(t, rec).withPublishedEvent().withStore(t, false)
}
