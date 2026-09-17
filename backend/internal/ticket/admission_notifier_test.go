package ticket_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

/*
The admission signal (spec 029 FR-008, FR-011; Constitution v9.0.0).

An admitted visitor is on the leaderboard, and the leaderboard lives in another
domain. This domain tells it through a port it declares and never learns what is
on the other side.

Two properties are the point. It is said ONLY for an admission that happened —
a refusal, a second scan or a revoked ticket put nobody on a board. And it is
OPTIONAL: Principle XI requires admission to behave exactly as before when
nothing is listening, which every other test in this package already asserts by
building its service without one.
*/

type admission struct {
	eventID uuid.UUID
	code    string
	at      time.Time
}

type recordingNotifier struct {
	mu    sync.Mutex
	calls []admission
}

func (r *recordingNotifier) Admitted(_ context.Context, eventID uuid.UUID, code string, at time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.calls = append(r.calls, admission{eventID: eventID, code: code, at: at})
}

func (r *recordingNotifier) admissions() []admission {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]admission(nil), r.calls...)
}

func storedAdmission(t *testing.T, f ticketFixture, code string) time.Time {
	t.Helper()
	var at time.Time
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT validated_at FROM tickets WHERE ticket_code = $1`, code).Scan(&at))
	return at
}

func TestAGateAdmissionIsAnnouncedOnceWithItsStoredMoment(t *testing.T) {
	f := newTicketFixture(t)
	notifier := &recordingNotifier{}
	svc := newTicketService(t, f).WithAdmissionNotifier(notifier)
	code := issuedTicket(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)
	require.NoError(t, err)

	calls := notifier.admissions()
	require.Len(t, calls, 1)
	assert.Equal(t, f.event.ID, calls[0].eventID)
	assert.Equal(t, code, calls[0].code)
	// The DATABASE's moment, not the Go clock's: the cached ranking and the one
	// rebuilt from `validated_at` must order two admissions the same way.
	assert.True(t, storedAdmission(t, f, code).Equal(calls[0].at),
		"announced %s, stored %s", calls[0].at, storedAdmission(t, f, code))
}

func TestTheSuperAdminsAdmissionIsAnnouncedToo(t *testing.T) {
	// FR-142 keeps the console's cross-event path. It admits a holder just as
	// surely, so it puts them on the board just as surely.
	f := newTicketFixture(t)
	notifier := &recordingNotifier{}
	svc := newTicketService(t, f).WithAdmissionNotifier(notifier)
	code := issuedTicket(t, f)

	_, err := svc.MarkUsed(context.Background(), code, uuid.NullUUID{})
	require.NoError(t, err)

	calls := notifier.admissions()
	require.Len(t, calls, 1)
	assert.Equal(t, f.event.ID, calls[0].eventID, "the event is the ticket's own")
	assert.True(t, storedAdmission(t, f, code).Equal(calls[0].at))
}

func TestARefusedAdmissionIsNotAnnounced(t *testing.T) {
	f := newTicketFixture(t)
	notifier := &recordingNotifier{}
	svc := newTicketService(t, f).WithAdmissionNotifier(notifier)
	code := issuedTicket(t, f)

	_, err := svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)
	require.NoError(t, err)

	// A second scan at the gate, and at the console — the console's path reaches
	// the guarded UPDATE and finds it already applied, which is the lost-race
	// branch.
	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)
	require.Error(t, err)
	_, err = svc.MarkUsed(context.Background(), code, uuid.NullUUID{})
	require.Error(t, err)
	// An unknown code.
	_, err = svc.MarkUsedAtGate(context.Background(), "GHOST234AB", f.event.ID, uuid.Nil)
	require.Error(t, err)

	assert.Len(t, notifier.admissions(), 1, "only the admission that happened was announced")
}

func TestARevokedTicketIsNotAnnounced(t *testing.T) {
	f := newTicketFixture(t)
	notifier := &recordingNotifier{}
	svc := newTicketService(t, f).WithAdmissionNotifier(notifier)
	code := issuedTicket(t, f)
	_, err := f.pool.Exec(context.Background(),
		`UPDATE tickets SET status_id = (SELECT id FROM master_ticket_status WHERE name = 'REVOKED')
		  WHERE ticket_code = $1`, code)
	require.NoError(t, err)

	_, err = svc.MarkUsedAtGate(context.Background(), code, f.event.ID, uuid.Nil)
	require.Error(t, err)
	_, err = svc.MarkUsed(context.Background(), code, uuid.NullUUID{})
	require.Error(t, err)

	assert.Empty(t, notifier.admissions())
}
