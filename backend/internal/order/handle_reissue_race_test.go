package order_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

// A booking racing a prefix change (spec 029 FR-037, research R11).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE WINDOW THE `FOR SHARE OF e` LOCK CLOSES, STATED PRECISELY.
//
// Without it: a booking reads the OLD prefix inside `CreateAttendeeSlot` and
// sits uncommitted. The prefix change runs — and its `UPDATE attendees` cannot
// see an uncommitted row, so it finishes "successfully". The booking then
// commits a handle under a prefix that no longer exists, and the event carries
// exactly one name the re-issue was supposed to have caught.
//
// With it, the two are ordered either way round: the booking waits for the
// prefix row and re-reads it, or the prefix change waits for the booking and
// then updates its row. Both outcomes leave ONE shape of name at the event,
// which is the whole point of FR-037.
//
// These tests hold a real transaction open across a real concurrent write, so
// they are as close to the production interleaving as a test can be.
// ─────────────────────────────────────────────────────────────────────────────

// raceFixture is an event with a ticket type, an order, and the prefix to start
// from.
type raceFixture struct {
	pool         *testsupport.Pool
	repo         *order.Repository
	eventID      uuid.UUID
	ticketTypeID uuid.UUID
	orderID      uuid.UUID
}

func newRaceFixture(t *testing.T, prefix string) raceFixture {
	t.Helper()
	repo, pool := newRepo(t)
	ctx := context.Background()

	event := testsupport.SeedEvent(t, pool, "prefix-race-"+uuid.NewString()[:8], "PUBLISHED")
	_, err := pool.Exec(ctx,
		`UPDATE events SET username_prefix = $2 WHERE id = $1`, event.ID, prefix)
	require.NoError(t, err)

	ticketType := testsupport.SeedTicketType(t, pool, event.ID, "Regular", "100000", 10)
	seeded := testsupport.SeedOrder(t, pool, "ORD-"+uuid.NewString()[:8], "PENDING")

	return raceFixture{
		pool: pool, repo: repo, eventID: event.ID,
		ticketTypeID: ticketType.ID, orderID: seeded.ID,
	}
}

/*
changePrefix runs the prefix change the way the event service does — the
`events` write and the re-stamp in ONE transaction — and reports when it
finished. Written here rather than called through `internal/event` because a
domain never imports another (Principle II); what is under test is the
statements' interleaving, which is the same either way.
*/
func (f raceFixture) changePrefix(t *testing.T, prefix string) <-chan error {
	t.Helper()
	done := make(chan error, 1)
	go func() {
		done <- func() error {
			ctx := context.Background()
			tx, err := f.pool.Begin(ctx)
			if err != nil {
				return err
			}
			defer func() { _ = tx.Rollback(ctx) }()

			if _, err := tx.Exec(ctx,
				`UPDATE events SET username_prefix = $2 WHERE id = $1`, f.eventID, prefix); err != nil {
				return err
			}
			if _, err := f.repo.ReissueDefaultHandles(ctx, tx, f.eventID, prefix); err != nil {
				return err
			}
			return tx.Commit(ctx)
		}()
	}()
	return done
}

func (f raceFixture) handleOf(t *testing.T, slotID uuid.UUID) string {
	t.Helper()
	var username string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT username FROM attendees WHERE id = $1`, slotID).Scan(&username))
	return username
}

func TestABookingHeldOpenAcrossAPrefixChangeStillEndsOnTheNewPrefix(t *testing.T) {
	f := newRaceFixture(t, "first")
	ctx := context.Background()

	tx, err := f.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()

	// The booking stamps a handle and HOLDS the transaction open. This is the
	// moment the race lives in.
	slotID, err := f.repo.CreateAttendeeSlot(ctx, tx, f.orderID,
		order.AttendeeRef{TicketTypeID: f.ticketTypeID})
	require.NoError(t, err)

	// The prefix change starts while the booking is still open. It must WAIT on
	// the share lock the slot insert took, rather than finishing over the top
	// of a row it cannot see.
	changed := f.changePrefix(t, "second")
	select {
	case err := <-changed:
		t.Fatalf("the prefix change did not wait for the open booking: %v", err)
	case <-time.After(300 * time.Millisecond):
	}

	require.NoError(t, tx.Commit(ctx))
	require.NoError(t, <-changed)

	// One shape of name at the event: the booking's handle followed.
	assert.Equal(t, "second", f.handleOf(t, slotID)[:len("second")],
		"a booking that committed during a prefix change kept the old prefix")
}

func TestABookingThatStartsDuringAPrefixChangeReadsTheNewPrefix(t *testing.T) {
	// The other order of the same race: the prefix change holds the row, and
	// the booking waits for it rather than reading a value about to be replaced.
	f := newRaceFixture(t, "first")
	ctx := context.Background()

	tx, err := f.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	_, err = tx.Exec(ctx,
		`UPDATE events SET username_prefix = 'second' WHERE id = $1`, f.eventID)
	require.NoError(t, err)

	booked := make(chan struct {
		id  uuid.UUID
		err error
	}, 1)
	go func() {
		bookingCtx := context.Background()
		bookingTx, err := f.pool.Begin(bookingCtx)
		if err != nil {
			booked <- struct {
				id  uuid.UUID
				err error
			}{uuid.Nil, err}
			return
		}
		id, err := f.repo.CreateAttendeeSlot(bookingCtx, bookingTx, f.orderID,
			order.AttendeeRef{TicketTypeID: f.ticketTypeID})
		if err == nil {
			err = bookingTx.Commit(bookingCtx)
		} else {
			_ = bookingTx.Rollback(bookingCtx)
		}
		booked <- struct {
			id  uuid.UUID
			err error
		}{id, err}
	}()

	// It must be waiting on the event row, not racing past it.
	select {
	case result := <-booked:
		t.Fatalf("the booking read the prefix during an open change: %v", result.err)
	case <-time.After(300 * time.Millisecond):
	}

	require.NoError(t, tx.Commit(ctx))
	result := <-booked
	require.NoError(t, result.err)

	assert.Equal(t, "second", f.handleOf(t, result.id)[:len("second")],
		"a booking that waited for a prefix change read the old prefix anyway")
}

func TestCheckoutCopyingAPeersHandleIsOrderedAgainstAPrefixChange(t *testing.T) {
	// `UpdateAttendeeDetails` COPIES a peer's handle for the same address, so it
	// can carry an old prefix forward exactly as the slot insert can.
	f := newRaceFixture(t, "first")
	ctx := context.Background()

	// A peer slot for the address, already stamped.
	peerTx, err := f.pool.Begin(ctx)
	require.NoError(t, err)
	peerID, err := f.repo.CreateAttendeeSlot(ctx, peerTx, f.orderID,
		order.AttendeeRef{TicketTypeID: f.ticketTypeID})
	require.NoError(t, err)
	_, err = peerTx.Exec(ctx,
		`UPDATE attendees SET email = 'ada@example.com' WHERE id = $1`, peerID)
	require.NoError(t, err)
	require.NoError(t, peerTx.Commit(ctx))

	// A second slot for the same address, filled in an open transaction.
	tx, err := f.pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()
	slotID, err := f.repo.CreateAttendeeSlot(ctx, tx, f.orderID,
		order.AttendeeRef{TicketTypeID: f.ticketTypeID})
	require.NoError(t, err)
	filled, err := f.repo.UpdateAttendeeDetails(ctx, tx, slotID, f.orderID, order.SlotDetails{
		Name: "Ada", Email: "ada@example.com", Phone: "081234567890",
		Dob: time.Date(1996, 4, 12, 0, 0, 0, 0, time.UTC), GenderID: 1,
	})
	require.NoError(t, err)
	require.True(t, filled)

	changed := f.changePrefix(t, "second")
	select {
	case err := <-changed:
		t.Fatalf("the prefix change did not wait for the open checkout: %v", err)
	case <-time.After(300 * time.Millisecond):
	}

	require.NoError(t, tx.Commit(ctx))
	require.NoError(t, <-changed)

	assert.Equal(t, "second", f.handleOf(t, slotID)[:len("second")],
		"a checkout that adopted a peer's handle kept the old prefix")
}

// A guard for the statement itself, away from the interleaving: it moves
// DEFAULT handles and nothing else.
func TestTheReissueLeavesAnythingThatIsNotADefaultHandleAlone(t *testing.T) {
	f := newRaceFixture(t, "first")
	ctx := context.Background()

	tx, err := f.pool.Begin(ctx)
	require.NoError(t, err)
	slotID, err := f.repo.CreateAttendeeSlot(ctx, tx, f.orderID,
		order.AttendeeRef{TicketTypeID: f.ticketTypeID})
	require.NoError(t, err)
	require.NoError(t, tx.Commit(ctx))

	// A row whose username is NOT default-shaped — the shape a migration or an
	// import could leave behind.
	_, err = f.pool.Exec(ctx,
		`UPDATE attendees SET username = 'Arjuna' WHERE id = $1`, slotID)
	require.NoError(t, err)

	moved := 0
	require.NoError(t, func() error {
		tx, err := f.pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		n, err := f.repo.ReissueDefaultHandles(ctx, tx, f.eventID, "second")
		if err != nil {
			return err
		}
		moved = int(n)
		return tx.Commit(ctx)
	}())

	assert.Equal(t, 0, moved)
	assert.Equal(t, "Arjuna", f.handleOf(t, slotID))
}
