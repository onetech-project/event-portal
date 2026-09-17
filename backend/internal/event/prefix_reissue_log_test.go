package event_test

import (
	"bytes"
	"context"
	"log/slog"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// FR-074, the prefix half: a rename says WHICH event and HOW MANY names moved,
// and never whose they were.
//
// The count is what an operator checks the change by — "42 handles followed" —
// and it is also the number that makes an accidental rename obvious. A name in
// the same record would attach a visitor's display identity to an event in
// whatever aggregator the logs ship to, which is the join FR-074 refuses.
func TestAPrefixChangeLogsTheCountAndNoName(t *testing.T) {
	pool := testsupport.RequirePool(t)
	ctx := context.Background()

	var emitted bytes.Buffer
	orders := order.NewRepository(pool)
	svc := event.NewService(pool, event.NewRepository(pool), orders,
		logger.NewWithWriter(&emitted, slog.LevelDebug)).WithHandleReissuer(orders)

	ev := testsupport.SeedEvent(t, pool, "prefix-log", "PUBLISHED")
	_, err := pool.Exec(ctx, `UPDATE events SET username_prefix = 'first' WHERE id = $1`, ev.ID)
	require.NoError(t, err)

	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "1000.00", 5)
	seeded := testsupport.SeedOrder(t, pool, "ORD-PREFIX-LOG", "PENDING")
	_, err = pool.Exec(ctx, `
		INSERT INTO attendees (order_id, ticket_type_id, email, username)
		VALUES ($1, $2, 'ada@example.com', 'first_00000001')`, seeded.ID, tt.ID)
	require.NoError(t, err)

	view, err := svc.SetEventPrefix(ctx, ev.ID, event.PrefixRequest{UsernamePrefix: "second"})
	require.NoError(t, err)
	assert.EqualValues(t, 1, view.Reissued)

	logs := emitted.String()
	assert.Contains(t, logs, "admin.event.prefix")
	assert.Contains(t, logs, ev.ID.String())
	assert.NotContains(t, logs, "ada@example.com")
	assert.NotContains(t, logs, "first_00000001")
	assert.NotContains(t, logs, "second_00000001")
}
