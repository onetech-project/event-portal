package order_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// Every read and write in this repository wraps its driver error with what it
// was doing. That is not decoration: a storage failure surfaces to an operator
// as a log line and nothing else, and "closed pool" alone does not say which of
// forty queries died. These sweep the whole surface by taking storage away and
// asserting each error still names its operation.
//
// The two failures are the two shapes real ones take. A closed pool is what a
// caller sees during shutdown or after exhausting connections; a closed
// transaction is what a caller sees when it keeps using a tx past its rollback,
// which is how a mishandled error inside TX-B actually manifests.

// deadPool returns a repository whose pool has been closed.
func deadPool(t *testing.T) *order.Repository {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := order.NewRepository(pool)
	pool.Close()
	return repo
}

// deadTx returns a repository and a transaction that has already been rolled
// back, so every call on it fails the way a tx used past its lifetime does.
func deadTx(t *testing.T) (*order.Repository, pgx.Tx) {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := order.NewRepository(pool)

	tx, err := pool.Begin(context.Background())
	require.NoError(t, err)
	require.NoError(t, tx.Rollback(context.Background()))
	return repo, tx
}

func TestPoolReadsNameTheirOperationWhenStorageIsGone(t *testing.T) {
	repo := deadPool(t)
	ctx := context.Background()
	id := uuid.New()

	cases := []struct {
		// name disambiguates the subtest; two calls may legitimately share a
		// wrap, so the wrap alone cannot name the case.
		name string
		want string
		call func() error
	}{
		{"list ticket types for order", "list ticket types for order", func() error {
			_, err := repo.ListTicketTypeIDsByOrderID(ctx, id)
			return err
		}},
		{"list attendees", "list attendees", func() error {
			_, err := repo.ListAttendeesByOrderID(ctx, id)
			return err
		}},
		{"list order items", "list order items", func() error {
			_, err := repo.ListOrderItemsByOrderID(ctx, id)
			return err
		}},
		{"list attendee slots", "list attendee slots", func() error {
			_, err := repo.ListAttendeeSlotsByOrderID(ctx, id)
			return err
		}},
		// Two queries share the wrap "list attendees": this one and
		// ListAttendeesByOrderID above. An operator reading either log line
		// learns the order failed to enumerate its attendees, which is the
		// distinction that matters; which of the two shapes it wanted is not.
		{"attendee ids for order", "list attendees", func() error {
			_, err := repo.AttendeeIDsForOrder(ctx, id)
			return err
		}},
		{"list active fees", "list active fees", func() error {
			_, err := repo.ListActiveFees(ctx, id)
			return err
		}},
		{"list order fees", "list order fees", func() error {
			_, err := repo.ListOrderFeesByOrderID(ctx, id)
			return err
		}},
		{"count global fees", "count global fees", func() error {
			_, err := repo.CountGlobalFees(ctx)
			return err
		}},
		{"list global fees", "list global fees", func() error {
			_, err := repo.ListGlobalFees(ctx, httpx.NewPageRequest(1, 20))
			return err
		}},
		{"count fees for event", "count fees for event", func() error {
			_, err := repo.CountFeesForEvent(ctx, id)
			return err
		}},
		{"list fees for event", "list fees for event", func() error {
			_, err := repo.ListFeesForEvent(ctx, id, httpx.NewPageRequest(1, 20))
			return err
		}},
		{"list all genders", "list all genders", func() error {
			_, err := repo.ListGenders(ctx)
			return err
		}},
		// The gender wraps read backwards from the method names: ListGenders
		// (every row) says "list all genders" and ListActiveGenders says
		// "list genders". Pinned here so a rename does not quietly swap them.
		{"list active genders", "list genders", func() error {
			_, err := repo.ListActiveGenders(ctx)
			return err
		}},
		{"order statuses", "order statuses", func() error {
			_, err := repo.OrderStatuses(ctx)
			return err
		}},
		{"get order", "get order", func() error {
			_, err := repo.GetOrderByID(ctx, id)
			return err
		}},
		{"get order by number", "get order by number", func() error {
			_, err := repo.GetOrderByNumber(ctx, "ORD-GONE")
			return err
		}},
		{"resolve order event", "resolve order event", func() error {
			_, err := repo.EventIDForOrder(ctx, id)
			return err
		}},
		{"check order number", "check order number", func() error {
			_, err := repo.OrderNumberExists(ctx, "ORD-GONE")
			return err
		}},
		{"list orders due for expiry", "list orders due for expiry", func() error {
			_, err := repo.ListOrdersDueForExpiry(ctx, time.Now(), 10)
			return err
		}},
		{"count sold tickets", "count sold tickets", func() error {
			_, err := repo.SoldCountByTicketType(ctx, []uuid.UUID{id})
			return err
		}},
		{"count sold packages", "count sold packages", func() error {
			_, err := repo.SoldCountByPackage(ctx, []uuid.UUID{id})
			return err
		}},
		{"set email_sent", "set email_sent", func() error { return repo.SetEmailSent(ctx, id) }},
		{"record terms agreement", "record terms agreement", func() error {
			_, err := repo.RecordTermsAgreement(ctx, id, id)
			return err
		}},
		{"delete fee", "delete fee", func() error { return repo.DeleteFee(ctx, id) }},
		{"get fee", "get fee", func() error {
			_, err := repo.GetFee(ctx, id)
			return err
		}},
		{"check global fee name", "check global fee name", func() error {
			_, err := repo.ActiveGlobalFeeNameTaken(ctx, "Levy", uuid.Nil)
			return err
		}},
		{"create fee", "create fee", func() error {
			_, err := repo.CreateFee(ctx, "Levy", "FIXED", decimal.NewFromInt(1), 1, true, nil)
			return err
		}},
		{"update fee", "update fee", func() error {
			_, err := repo.UpdateFee(ctx, id, "Levy", "FIXED", decimal.NewFromInt(1), 1, true)
			return err
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.call()
			require.Error(t, err, "a closed pool cannot answer")
			assert.Contains(t, err.Error(), tc.want,
				"the wrap is what tells an operator which query died")
		})
	}
}

func TestTransactionalCallsNameTheirOperationWhenTheTxIsGone(t *testing.T) {
	repo, tx := deadTx(t)
	ctx := context.Background()
	id := uuid.New()

	cases := []struct {
		// name disambiguates the subtest; two calls may legitimately share a
		// wrap, so the wrap alone cannot name the case.
		name string
		want string
		call func() error
	}{
		{"check orders for package", "check orders for package", func() error {
			_, err := repo.HasOrdersForPackage(ctx, tx, id)
			return err
		}},
		{"check pending orders for package", "check pending orders for package", func() error {
			_, err := repo.HasPendingOrdersForPackage(ctx, tx, id)
			return err
		}},
		{"list quota holds", "list quota holds", func() error {
			_, err := repo.ListQuotaHoldsByOrderID(ctx, tx, id)
			return err
		}},
		{"list active fees", "list active fees", func() error {
			_, err := repo.ListActiveFeesTx(ctx, tx, id)
			return err
		}},
		{"create order fee", "create order fee", func() error {
			return repo.CreateOrderFee(ctx, tx, id, "PPN (11%)", decimal.NewFromInt(1), 1)
		}},
		{"create order item", "create order item", func() error {
			return repo.CreateOrderItem(ctx, tx, id, order.TicketLine(id), 1, decimal.NewFromInt(1))
		}},
		{"create attendee slot", "create attendee slot", func() error {
			_, err := repo.CreateAttendeeSlot(ctx, tx, id, order.AttendeeRef{TicketTypeID: id})
			return err
		}},
		{"check orders for ticket type", "check orders for ticket type", func() error {
			_, err := repo.HasOrdersForTicketType(ctx, tx, id)
			return err
		}},
		{"check orders for ticket types", "check orders for ticket types", func() error {
			_, err := repo.HasOrdersForTicketTypes(ctx, tx, []uuid.UUID{id})
			return err
		}},
		{"update attendee details", "update attendee details", func() error {
			_, err := repo.UpdateAttendeeDetails(ctx, tx, id, id, order.SlotDetails{Name: "Budi"})
			return err
		}},
		{"update order status", "update order status", func() error {
			_, err := repo.UpdateOrderStatusIfPending(ctx, tx, id, "CANCELLED")
			return err
		}},
		{"update order status from", "update order status from", func() error {
			_, err := repo.UpdateOrderStatusFrom(ctx, tx, id, "EXPIRED", "PAID")
			return err
		}},
		{"update order buyer", "update order buyer", func() error {
			_, err := repo.UpdateOrderBuyer(ctx, tx, id, order.BuyerDetails{
				Name: "Budi", Email: "budi@example.com", Phone: "0811",
			})
			return err
		}},
		{"update payment details", "update payment details", func() error {
			return repo.UpdatePaymentDetails(ctx, tx, id, order.PaymentDetails{Provider: "manjo"})
		}},
		{"stamp payment details", "stamp payment details", func() error {
			_, err := repo.UpdatePaymentDetailsIfUnstarted(ctx, tx, id, order.PaymentDetails{Provider: "manjo"})
			return err
		}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.call()
			require.Error(t, err, "a rolled-back transaction cannot answer")
			assert.Contains(t, err.Error(), tc.want)
		})
	}
}

// CreateBookedOrder is the one write whose failure the service RECOVERS from: a
// unique violation on the order number means redraw, not fail. Every other
// failure has to stay distinguishable from that one, or checkout would retry
// forever against a database that is simply gone.
func TestCreateBookedOrderReportsAStorageFailureAsItselfNotAsATakenNumber(t *testing.T) {
	repo, tx := deadTx(t)

	_, err := repo.CreateBookedOrder(context.Background(), tx, "ORD-GONE",
		decimal.NewFromInt(1), decimal.NewFromInt(1), time.Now().Add(time.Hour))

	require.Error(t, err)
	assert.NotErrorIs(t, err, order.ErrOrderNumberTaken,
		"a dead transaction must not read as a number collision — the service would redraw and retry forever")
	assert.Contains(t, err.Error(), "create booked order")
}
