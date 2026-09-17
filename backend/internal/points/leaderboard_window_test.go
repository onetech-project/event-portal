package points_test

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// Spec 028, FR-275. Nobody earns outside the leaderboard window.
//
// Before this, neither the till's scan nor its sale, nor the booth's scan nor
// its award, read the window. A credit after the leaderboard closed moved a
// balance and was then excluded from the ranking by the window's own predicate
// — a credit nobody was competing for. Editing a ticket type's dates changed
// nothing, correctly: the till ignores the ADMISSION window (A-07). The
// LEADERBOARD window is what ends earning.
//
// Windows here are set relative to NOW, because the refusal is PostgreSQL's
// answer against its own `now()` — there is no clock to inject, deliberately
// (research Decision 31), so a test cannot pretend the time is anything else.

func hoursFromNow(h int) *time.Time {
	at := time.Now().Add(time.Duration(h) * time.Hour)
	return &at
}

// closeWindow sets a window that ended an hour ago.
func (f fixture) closeWindow(t *testing.T) {
	t.Helper()
	f.setWindow(t, hoursFromNow(-3), hoursFromNow(-1))
}

func requireRefused(t *testing.T, err error, code string) *apperr.Error {
	t.Helper()
	require.Error(t, err)

	var appErr *apperr.Error
	require.True(t, errors.As(err, &appErr), "got %T: %v", err, err)
	assert.Equal(t, code, appErr.Code)
	// A CONFLICT: the ticket is fine and so is the operator; the event is simply
	// not awarding points right now.
	assert.Equal(t, http.StatusConflict, appErr.HTTPStatus)
	return appErr
}

// missingTickets is the ticket domain answering "no such ticket" — the stub a
// scan of a QR from a cereal box meets.
type missingTickets struct{}

func (missingTickets) HolderOf(context.Context, string) (points.TicketHolder, error) {
	return points.TicketHolder{}, points.ErrTicketNotFound
}

func (missingTickets) HolderByID(context.Context, uuid.UUID) (points.TicketHolder, error) {
	return points.TicketHolder{}, points.ErrTicketNotFound
}

func (missingTickets) HoldsTicketAt(context.Context, uuid.UUID, string) (bool, error) {
	return false, nil
}

func (missingTickets) HoldsLiveTicketAt(context.Context, uuid.UUID, string) (bool, error) {
	return false, nil
}

func (missingTickets) AdmittedAt(context.Context, uuid.UUID, string) (bool, error) {
	return false, nil
}

func TestAClosedLeaderboardRefusesTheScanAndNamesTheWindow(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.closeWindow(t)

	_, err := f.svc.ResolveTicket(context.Background(), f.eventID, f.code)

	appErr := requireRefused(t, err, apperr.CodeLeaderboardClosed)
	// The window travels in the envelope's data, so the scanner can name it
	// without parsing this sentence.
	data, ok := appErr.Data.(map[string]any)
	require.True(t, ok, "data is %T", appErr.Data)
	assert.NotNil(t, data["from"])
	assert.NotNil(t, data["to"])
}

func TestALeaderboardNotYetOpenRefusesWithItsOwnCode(t *testing.T) {
	// A different code from "closed", because the operator's next sentence is
	// different: "points open at nine" is not "points have closed".
	f := newFixture(t, &noRanking{})
	f.setWindow(t, hoursFromNow(24), nil)

	_, err := f.svc.ResolveTicket(context.Background(), f.eventID, f.code)

	requireRefused(t, err, apperr.CodeLeaderboardNotOpen)
}

func TestAnUnsetBoundNeverRefuses(t *testing.T) {
	// Both bounds NULL is the normal state of a new event, and each bound alone
	// is unlimited on its own side. Refusing on NULL would stop every till on
	// every event nobody had configured yet.
	f := newFixture(t, &noRanking{})

	for name, window := range map[string][2]*time.Time{
		"no window at all":       {nil, nil},
		"only a start, passed":   {hoursFromNow(-1), nil},
		"only an end, still due": {nil, hoursFromNow(1)},
	} {
		t.Run(name, func(t *testing.T) {
			f.setWindow(t, window[0], window[1])
			_, err := f.svc.ResolveTicket(context.Background(), f.eventID, f.code)
			assert.NoError(t, err)
		})
	}
}

func TestTheWindowHasTheRankingsShape(t *testing.T) {
	// Half-open [from, to), as the ranking counts. A start that has passed
	// admits; an end that has passed refuses. A refusal that disagreed with the
	// ranking about a boundary would credit an entry the board then ignores —
	// the defect this requirement exists to close.
	f := newFixture(t, &noRanking{})

	f.setWindow(t, hoursFromNow(-1), hoursFromNow(1))
	_, err := f.svc.ResolveTicket(context.Background(), f.eventID, f.code)
	require.NoError(t, err, "inside the window")

	past := time.Now().Add(-time.Minute)
	f.setWindow(t, nil, &past)
	_, err = f.svc.ResolveTicket(context.Background(), f.eventID, f.code)
	requireRefused(t, err, apperr.CodeLeaderboardClosed)
}

func TestAnUnrecognisedCodeIsStillNotFoundAfterTheWindowCloses(t *testing.T) {
	// FR-275's precedence, which keeps FR-078 and FR-142 true: a code that is
	// not a ticket for this event is refused as not recognised FIRST, whatever
	// the window. Checking the window before the lookup would answer a QR from
	// a cereal box with "points have closed".
	f := newFixture(t, &noRanking{})
	f.closeWindow(t)

	t.Run("no such ticket", func(t *testing.T) {
		svc := points.NewService(f.pool, f.repo, missingTickets{}, &noRanking{},
			testsupport.DiscardLogger())
		_, err := svc.ResolveTicket(context.Background(), f.eventID, "GHOST234AB")

		var appErr *apperr.Error
		require.True(t, errors.As(err, &appErr), "got %T: %v", err, err)
		assert.Equal(t, http.StatusNotFound, appErr.HTTPStatus)
		assert.Equal(t, apperr.CodeTicketNotFound, appErr.Code)
	})

	t.Run("another event's ticket", func(t *testing.T) {
		svc := points.NewService(f.pool, f.repo, stubTickets{holder: points.TicketHolder{
			TicketID: f.ticketID(t), TicketCode: f.code, EventID: uuid.New(),
			Email: f.email, Name: "Ada", Admitted: true,
		}}, &noRanking{}, testsupport.DiscardLogger())
		_, err := svc.ResolveTicket(context.Background(), f.eventID, f.code)

		var appErr *apperr.Error
		require.True(t, errors.As(err, &appErr), "got %T: %v", err, err)
		assert.Equal(t, http.StatusNotFound, appErr.HTTPStatus)
	})
}

func TestAClosedWindowIsReportedBeforeAdmission(t *testing.T) {
	// The window before admission: "send them to the gate first" is a useless
	// instruction once nobody can earn, whoever they are.
	f := newFixture(t, &noRanking{}).notAdmitted(t)
	f.closeWindow(t)

	_, err := f.svc.ResolveTicket(context.Background(), f.eventID, f.code)

	requireRefused(t, err, apperr.CodeLeaderboardClosed)
}

func TestASaleOutsideTheWindowWritesNothing(t *testing.T) {
	// Asserted on the TABLES, because a sale that wrote its transaction and then
	// failed would return an error too.
	f := newFixture(t, &noRanking{})
	f.closeWindow(t)

	_, err := f.sale(t, "25000")

	requireRefused(t, err, apperr.CodeLeaderboardClosed)
	assert.Equal(t, 0, f.count(t, "tenant_transactions"))
	assert.Equal(t, 0, f.count(t, "visitor_point_ledger"))
	assert.True(t, f.balance(t).IsZero(), "balance moved: %s", f.balance(t))
}

func TestAScanInsideTheWindowAndASaleAfterItClosesIsRefused(t *testing.T) {
	// The boundary FR-275 names: the operator saw the form while points were
	// open, and pressed submit after they closed. Deterministic — the window is
	// closed between the two calls rather than waited out.
	//
	// What this cannot tell apart is WHICH of the sale's two checks refused it:
	// the one ResolveTicket repeats before the transaction, or the one that is
	// the transaction's first statement. The award test below can, because an
	// award makes no check before its transaction.
	f := newFixture(t, &noRanking{})
	f.setWindow(t, hoursFromNow(-1), hoursFromNow(1))

	_, err := f.svc.ResolveTicket(context.Background(), f.eventID, f.code)
	require.NoError(t, err, "the scan happened while points were open")

	f.closeWindow(t)
	_, err = f.sale(t, "25000")

	requireRefused(t, err, apperr.CodeLeaderboardClosed)
	assert.Equal(t, 0, f.count(t, "visitor_point_ledger"))
}

func TestAnAwardOutsideTheWindowKeepsTheVisitorsAllowance(t *testing.T) {
	// The booth's own half. AwardPoints makes NO window check before its
	// transaction, so this refusal can only be the in-transaction guard — which
	// is also what proves it runs before the claim.
	f := newFixture(t, &noRanking{})
	limit := int32(1)
	booth := f.boothWithLimit(t, &limit)
	f.closeWindow(t)

	_, err := f.award(t, booth)

	requireRefused(t, err, apperr.CodeLeaderboardClosed)
	var claims int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM booth_ticket_awards WHERE booth_id = $1`, booth).Scan(&claims))
	assert.Equal(t, 0, claims, "a refused award consumed the visitor's allowance")
	assert.Equal(t, 0, f.count(t, "visitor_point_ledger"))

	// And the one go is still there once points reopen.
	f.setWindow(t, nil, nil)
	result, err := f.award(t, booth)
	require.NoError(t, err)
	assert.True(t, result.PointsAwarded.Equal(decimalTen()))
}

func TestAnAdjustmentStillSucceedsAfterTheWindowCloses(t *testing.T) {
	// FR-275 names the till and the booth. An admin correction after close is
	// permitted by decision (2026-09-10): written at its own time, it moves the
	// balance and not the ranking. A guard placed in Repository.Credit — which
	// Adjust shares — would fail this.
	f := newFixture(t, &noRanking{})
	f.closeWindow(t)

	_, err := f.svc.Adjust(context.Background(), points.AdjustRequest{
		EventID: f.eventID, Admin: f.cashier, Email: f.email,
		Delta:  decimal.RequireFromString("40"),
		Reason: "Correction after the leaderboard closed",
	})

	require.NoError(t, err)
	assert.Equal(t, 1, f.count(t, "visitor_point_ledger"))
}

// --- The window must fall inside the event's own dates ----------------------
//
// Clarified 2026-09-16, after an organiser set "1–30 September" and asked why
// the board disagreed with them. The duration decides which ledger entries are
// COUNTED, and one set outside the event counts a span during which the event
// was not running — an all-time board wearing a duration's clothes.
//
// A WRITE-TIME RULE ON THIS ENDPOINT, and deliberately not an invariant: event
// dates are editable, and refusing an event's date change because of a duration
// set weeks earlier on another screen would block a routine correction. Moving
// the event leaves the stored window alone; the next save of the DURATION is
// what has to fit.
//
// DAY-GRANULAR, so the API and the calendar agree exactly: the picker disables
// whole days outside the event, which means 00:00 on the event's first day is
// selectable even when the event itself starts at 09:00.

// eventRuns re-dates the fixture's event, which SeedEvent puts 30 days out.
func (f fixture) eventRuns(t *testing.T, from, to time.Time) {
	t.Helper()
	_, err := f.pool.Exec(context.Background(),
		`UPDATE events SET start_date = $2, end_date = $3 WHERE id = $1`, f.eventID, from, to)
	require.NoError(t, err)
}

func TestADurationOutsideTheEventsDatesIsRefused(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.eventRuns(t, time.Now().Add(-24*time.Hour), time.Now().Add(24*time.Hour))

	// A week before the event opened.
	_, err := f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
		points.LeaderboardWindow{From: hoursFromNow(-24 * 7), To: hoursFromNow(1)})

	var appErr *apperr.Error
	require.True(t, errors.As(err, &appErr), "got %T: %v", err, err)
	assert.Equal(t, apperr.CodeValidation, appErr.Code)
	assert.Equal(t, http.StatusBadRequest, appErr.HTTPStatus)
	assert.Contains(t, appErr.Message, "event")

	// And it stored NOTHING: a refusal that half-applied would leave the board
	// counting a span the admin was told was rejected.
	settings, err := f.repo.Settings(context.Background(), f.eventID)
	require.NoError(t, err)
	assert.Nil(t, settings.LeaderboardFrom)
	assert.Nil(t, settings.LeaderboardTo)
}

func TestADurationEndingAfterTheEventIsRefused(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.eventRuns(t, time.Now().Add(-24*time.Hour), time.Now().Add(24*time.Hour))

	_, err := f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
		points.LeaderboardWindow{From: hoursFromNow(-1), To: hoursFromNow(24 * 7)})

	requireValidationNaming(t, err, "event")
}

func TestADurationInsideTheEventIsStored(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.eventRuns(t, time.Now().Add(-24*time.Hour), time.Now().Add(24*time.Hour))

	stored, err := f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
		points.LeaderboardWindow{From: hoursFromNow(-2), To: hoursFromNow(2)})

	require.NoError(t, err)
	require.NotNil(t, stored.From)
	require.NotNil(t, stored.To)
}

func TestTheRuleIsDayGranularSoItAgreesWithTheCalendar(t *testing.T) {
	// The event starts at 09:00 today and the duration opens at 00:00 today.
	// The picker offers that day, so the API must accept that day — a rule
	// tighter than the control that feeds it refuses what the admin was invited
	// to choose, with no way to tell why.
	now := time.Now()
	start := time.Date(now.Year(), now.Month(), now.Day(), 9, 0, 0, 0, now.Location())
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	endOfDay := time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 0, 0, now.Location())

	f := newFixture(t, &noRanking{})
	f.eventRuns(t, start, start.Add(6*time.Hour))

	_, err := f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
		points.LeaderboardWindow{From: &midnight, To: &endOfDay})

	require.NoError(t, err, "a time inside the event's own DAYS was refused")
}

func TestAnUnboundedDurationIsStillAccepted(t *testing.T) {
	// NULL is not "outside the event", it is "no bound" — the all-time board,
	// and the normal state of an event nobody has configured (FR-131).
	f := newFixture(t, &noRanking{})
	f.eventRuns(t, time.Now().Add(-24*time.Hour), time.Now().Add(24*time.Hour))

	_, err := f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
		points.LeaderboardWindow{From: nil, To: nil})

	require.NoError(t, err)
}

func requireValidationNaming(t *testing.T, err error, word string) {
	t.Helper()
	var appErr *apperr.Error
	require.True(t, errors.As(err, &appErr), "got %T: %v", err, err)
	assert.Equal(t, apperr.CodeValidation, appErr.Code)
	assert.Contains(t, appErr.Message, word)
}

func TestADurationBeginningAfterTheEventEndedIsRefused(t *testing.T) {
	// The other side of the same rule, and the one a single "starts too early"
	// check leaves open: a duration set for next week on an event that finished
	// yesterday counts a span with no event in it.
	f := newFixture(t, &noRanking{})
	f.eventRuns(t, time.Now().Add(-48*time.Hour), time.Now().Add(-24*time.Hour))

	_, err := f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
		points.LeaderboardWindow{From: hoursFromNow(24), To: nil})

	requireValidationNaming(t, err, "event")
}

func TestADurationEndingBeforeTheEventBeganIsRefused(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.eventRuns(t, time.Now().Add(24*time.Hour), time.Now().Add(48*time.Hour))

	_, err := f.svc.SetLeaderboardWindow(context.Background(), f.eventID, f.cashier,
		points.LeaderboardWindow{From: nil, To: hoursFromNow(-24)})

	requireValidationNaming(t, err, "event")
}
