package payment_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/payment"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

// The payments table is the audit trail: it is what an operator reads to work
// out what a gateway actually said about an order. A failure to write or read
// it has to name itself, or the reconciliation view goes blank for a reason
// nobody can reconstruct afterwards.

func deadPaymentRepo(t *testing.T) *payment.Repository {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := payment.NewRepository(pool)
	pool.Close()
	return repo
}

func TestPaymentCallsNameTheirOperationWhenStorageIsGone(t *testing.T) {
	repo := deadPaymentRepo(t)
	ctx := context.Background()
	id := uuid.New()

	cases := []struct {
		name string
		call func() error
	}{
		{"record payment notification", func() error {
			return repo.CreatePayment(ctx, payment.PaymentLog{
				OrderID:       id,
				Provider:      "manjo",
				TransactionID: "tx-gone",
				Status:        "settlement",
				RawResponse:   []byte(`{"transaction_status":"settlement"}`),
			})
		}},
		{"list payments for order", func() error {
			_, err := repo.ListByOrder(ctx, id)
			return err
		}},
		{"read external reference for order", func() error {
			_, err := repo.ExternalRefByOrderID(ctx, id)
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

// A settle refusal is written into a 200 response body the gateway never reads
// and a log line an operator does. The message is therefore the entire report:
// it has to name the order and say how many ticket types came up short, so the
// operator knows both which order to look at and how big the problem is before
// opening anything.
func TestSettleRefusedErrorNamesTheOrderAndSizesTheShortfall(t *testing.T) {
	err := &payment.SettleRefusedError{
		OrderNumber: "ORD-20260902-0001",
		Shortfalls: []payment.QuotaShortfall{
			{TicketTypeName: "Day 1", Required: 3, Remaining: 1},
			{TicketTypeName: "Day 2", Required: 2, Remaining: 0},
		},
	}

	msg := err.Error()

	assert.Contains(t, msg, "ORD-20260902-0001", "the operator needs the order to look up")
	assert.Contains(t, msg, "2 ticket type(s)", "and how many came up short")
	assert.Contains(t, msg, "cannot be settled")
}

// One shortfall reports as one, not as a pluralised zero — the count is read off
// the slice rather than assumed.
func TestSettleRefusedErrorCountsExactlyTheShortfallsItCarries(t *testing.T) {
	one := &payment.SettleRefusedError{
		OrderNumber: "ORD-1",
		Shortfalls:  []payment.QuotaShortfall{{TicketTypeName: "Day 1", Required: 1}},
	}
	assert.Contains(t, one.Error(), "1 ticket type(s)")

	// A refusal with no shortfalls should never be constructed, but if one is,
	// the message says zero rather than crashing on a nil slice.
	none := &payment.SettleRefusedError{OrderNumber: "ORD-2"}
	assert.Contains(t, none.Error(), "0 ticket type(s)")
	assert.Contains(t, none.Error(), "ORD-2")
}
