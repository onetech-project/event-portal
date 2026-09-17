package ticket_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/internal/ticket"
)

// A ticket read failing at the gate is the worst-timed failure in the system:
// a guest is standing there and an operator has seconds to decide whether the
// scanner is broken or the code is. Every call wraps its driver error with what
// it was doing, so the log line says which. These take storage away and assert
// the wrap survives.

func deadTicketRepo(t *testing.T) *ticket.Repository {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := ticket.NewRepository(pool)
	pool.Close()
	return repo
}

func TestTicketReadsNameTheirOperationWhenStorageIsGone(t *testing.T) {
	repo := deadTicketRepo(t)
	ctx := context.Background()
	id := uuid.New()

	cases := []struct {
		name string
		call func() error
	}{
		{"get ticket detail", func() error {
			_, err := repo.GetDetailByCode(ctx, "TIX-GONE")
			return err
		}},
		{"get ticket status", func() error {
			_, err := repo.GetStatusByCode(ctx, "TIX-GONE")
			return err
		}},
		{"mark ticket used", func() error {
			_, _, err := repo.MarkUsed(ctx, "TIX-GONE", uuid.NullUUID{})
			return err
		}},
		{"list tickets", func() error {
			_, err := repo.ListByOrderID(ctx, id)
			return err
		}},
		{"list ticket details", func() error {
			_, err := repo.ListDetailsByOrderID(ctx, id)
			return err
		}},
		{"count tickets", func() error {
			_, err := repo.CountByOrderID(ctx, id)
			return err
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.call()
			require.Error(t, err, "a closed pool cannot answer")
			assert.Contains(t, err.Error(), tc.name,
				"the wrap is what tells an operator which query died")
		})
	}
}

// CreateTicket is the only write, and it runs inside the settle transaction. A
// failure past that transaction's life has to name itself rather than surface
// as a bare driver string, because the settle path logs it and moves on — this
// wrap is the only record that a paid order failed to mint a ticket.
func TestCreateTicketNamesItsOperationWhenTheTxIsGone(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := ticket.NewRepository(pool)
	ctx := context.Background()

	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	require.NoError(t, tx.Rollback(ctx))

	err = repo.CreateTicket(ctx, tx, "TIX-GONE", uuid.New(), uuid.New())

	require.Error(t, err)
	assert.Contains(t, err.Error(), "create ticket")
}

// WithTx-less construction: the repository takes any DBTX, so a transaction can
// be handed to NewRepository directly. That path has to behave the same.
func TestARepositoryBuiltOverATransactionReadsInsideIt(t *testing.T) {
	f := newTicketFixture(t)
	ctx := context.Background()

	tx, err := f.pool.Begin(ctx)
	require.NoError(t, err)
	t.Cleanup(func() { _ = tx.Rollback(ctx) })

	inTx := ticket.NewRepository(tx)
	require.NoError(t, inTx.CreateTicket(ctx, tx, "TIX-INTX", f.orderID, f.attendee))

	// Visible to the transaction that wrote it...
	found, err := inTx.ListByOrderID(ctx, f.orderID)
	require.NoError(t, err)
	require.Len(t, found, 1)
	assert.Equal(t, "TIX-INTX", found[0].TicketCode)

	// ...and not to anyone else until it commits.
	outside, err := f.repo.ListByOrderID(ctx, f.orderID)
	require.NoError(t, err)
	assert.Empty(t, outside, "an uncommitted ticket is not yet a ticket")
}
