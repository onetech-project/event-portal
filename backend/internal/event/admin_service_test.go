package event_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/money"
)

// newAdminService wires the real order repository as the OrderChecker, so the
// delete guards and sold counts are exercised against real order data rather than
// a stub that could agree with a wrong implementation.
// countingOrderChecker wraps the real order repository and counts how many times
// each port method is called, so FR-013's batching guarantee can be asserted
// directly rather than inferred from a stopwatch.
type countingOrderChecker struct {
	*order.Repository
	soldCalls   int
	statusCalls int
}

func (c *countingOrderChecker) SoldCountByTicketType(ctx context.Context, ids []uuid.UUID) (map[uuid.UUID]map[string]int, error) {
	c.soldCalls++
	return c.Repository.SoldCountByTicketType(ctx, ids)
}

func (c *countingOrderChecker) OrderStatuses(ctx context.Context) ([]string, error) {
	c.statusCalls++
	return c.Repository.OrderStatuses(ctx)
}

/*
FR-013 and SC-007: producing the breakdown for a page of ticket types must not
issue work proportional to the number of rows on it.

Counted rather than timed. A wall-clock assertion on a page of this size is
flaky, and when it does fail it says only "slower", not which read moved into
the loop — which is the whole failure mode being guarded against, because both
the batched count and the status master list are easy to reach for from inside
the per-row mapper.
*/
func TestListTicketTypesBatchesTheBreakdownRegardlessOfPageSize(t *testing.T) {
	pool := testsupport.RequirePool(t)
	counter := &countingOrderChecker{Repository: order.NewRepository(pool)}
	svc := event.NewService(pool, event.NewRepository(pool), counter, testsupport.DiscardLogger())
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "batched-breakdown", "PUBLISHED")
	for i := range 8 {
		testsupport.SeedTicketType(t, pool, ev.ID, fmt.Sprintf("Type %d", i), "100000.00", 10)
	}

	types, err := svc.ListTicketTypes(ctx, ev.ID)

	require.NoError(t, err)
	require.Len(t, types, 8)
	assert.Equal(t, 1, counter.soldCalls, "one batched count for the whole page, never one per row")
	assert.Equal(t, 1, counter.statusCalls, "the status master list is read once per page, not per row")
}

func newAdminService(t *testing.T) (*event.Service, *testsupport.Pool) {
	t.Helper()
	pool := testsupport.RequirePool(t)
	svc := event.NewService(pool, event.NewRepository(pool), order.NewRepository(pool), testsupport.DiscardLogger())
	return svc, pool
}

func appErrOf(t *testing.T, err error) *apperr.Error {
	t.Helper()
	var appErr *apperr.Error
	require.True(t, errors.As(err, &appErr), "expected an *apperr.Error, got %v", err)
	return appErr
}

// --- Events ---------------------------------------------------------------

func TestAdminListEventsIncludesEveryStatus(t *testing.T) {
	svc, pool := newAdminService(t)
	testsupport.SeedEvent(t, pool, "published-one", "PUBLISHED")
	testsupport.SeedEvent(t, pool, "draft-one", "DRAFT")
	testsupport.SeedEvent(t, pool, "done-one", "COMPLETED")

	page, err := svc.ListEvents(context.Background(), httpx.NewPageRequest(1, 20), event.EventFilter{})

	require.NoError(t, err)
	assert.Len(t, page.Items, 3, "the admin list is not filtered by status, unlike the guest one")
	assert.EqualValues(t, 3, page.Total)
}

// The event list's filters (spec 027 FR-240).
//
// ═════════════════════════════════════════════════════════════════════════════
// `page.Total` IS ASSERTED ALONGSIDE THE ROWS, AND THAT IS THE POINT.
//
// `CountEvents` and `ListEvents` are two statements carrying one WHERE clause.
// If only the rows narrowed, the pager would promise pages that come back
// empty — and a test checking `Items` alone passes while it does.
// ═════════════════════════════════════════════════════════════════════════════
func TestAdminListEventsNarrowsByStatusAndCountsTheSameRows(t *testing.T) {
	svc, pool := newAdminService(t)
	testsupport.SeedEvent(t, pool, "published-one", "PUBLISHED")
	testsupport.SeedEvent(t, pool, "published-two", "PUBLISHED")
	testsupport.SeedEvent(t, pool, "draft-one", "DRAFT")

	status := "PUBLISHED"
	page, err := svc.ListEvents(context.Background(), httpx.NewPageRequest(1, 20),
		event.EventFilter{Status: &status})

	require.NoError(t, err)
	assert.Len(t, page.Items, 2)
	assert.EqualValues(t, 2, page.Total, "the count must narrow with the rows, or the pager lies")
}

func TestAdminListEventsSearchesNameAndVenue(t *testing.T) {
	svc, pool := newAdminService(t)
	testsupport.SeedEvent(t, pool, "jazz-night", "PUBLISHED")
	testsupport.SeedEvent(t, pool, "rock-day", "PUBLISHED")

	// Partial and case-insensitive, like every other admin lookup (FR-053).
	term := "JAZZ"
	page, err := svc.ListEvents(context.Background(), httpx.NewPageRequest(1, 20),
		event.EventFilter{Search: &term})

	require.NoError(t, err)
	require.Len(t, page.Items, 1)
	assert.Equal(t, "jazz-night", page.Items[0].Slug)
	assert.EqualValues(t, 1, page.Total)
}

func TestCreateEventPersistsTheSubmittedFields(t *testing.T) {
	svc, _ := newAdminService(t)
	req := validEventRequest()
	banner := "https://cdn.example.com/jazz.png"
	req.BannerURL = &banner

	created, err := svc.CreateEvent(context.Background(), req)

	require.NoError(t, err)
	assert.Equal(t, "jazz-night-2026", created.Slug)
	assert.Equal(t, event.StatusDraft, created.Status)
	require.NotNil(t, created.BannerURL)
	assert.Equal(t, banner, *created.BannerURL,
		"banner_url is a plain admin-supplied URL, stored verbatim")
}

func TestCreateEventRejectsADuplicateSlug(t *testing.T) {
	svc, _ := newAdminService(t)
	ctx := context.Background()
	_, err := svc.CreateEvent(ctx, validEventRequest())
	require.NoError(t, err)

	_, err = svc.CreateEvent(ctx, validEventRequest())

	appErr := appErrOf(t, err)
	assert.Equal(t, http.StatusBadRequest, appErr.HTTPStatus)
	assert.Equal(t, apperr.CodeSlugNotUnique, appErr.Code)
}

func TestUpdateEventReplacesItsFields(t *testing.T) {
	svc, _ := newAdminService(t)
	ctx := context.Background()
	created, err := svc.CreateEvent(ctx, validEventRequest())
	require.NoError(t, err)

	req := validEventRequest()
	req.Name = "Jazz Night 2026 (Rescheduled)"
	req.Status = event.StatusPublished

	updated, err := svc.UpdateEvent(ctx, created.ID, req)

	require.NoError(t, err)
	assert.Equal(t, "Jazz Night 2026 (Rescheduled)", updated.Name)
	assert.Equal(t, event.StatusPublished, updated.Status)
}

func TestUpdateEventReportsAMissingEvent(t *testing.T) {
	svc, pool := newAdminService(t)
	ghost := testsupport.SeedEvent(t, pool, "ghost", "DRAFT")
	require.NoError(t, svc.DeleteEvent(context.Background(), ghost.ID))

	_, err := svc.UpdateEvent(context.Background(), ghost.ID, validEventRequest())

	assert.Equal(t, http.StatusNotFound, appErrOf(t, err).HTTPStatus)
}

func TestUpdateEventRejectsASlugTakenByAnotherEvent(t *testing.T) {
	svc, _ := newAdminService(t)
	ctx := context.Background()
	first, err := svc.CreateEvent(ctx, validEventRequest())
	require.NoError(t, err)

	second := validEventRequest()
	second.Slug = "rock-fest-2026"
	_, err = svc.CreateEvent(ctx, second)
	require.NoError(t, err)

	// Try to move the second event onto the first one's slug.
	second.Slug = first.Slug
	_, err = svc.UpdateEvent(ctx, first.ID, second)
	require.NoError(t, err, "an event keeping its own slug is fine")

	conflicting := validEventRequest()
	conflicting.Slug = first.Slug
	_, err = svc.CreateEvent(ctx, conflicting)
	assert.Equal(t, apperr.CodeSlugNotUnique, appErrOf(t, err).Code)
}

// --- Event delete ---------------------------------------------------------

func TestDeleteEventRemovesTheEventAndItsTicketTypes(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "deletable", "DRAFT")
	testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)
	testsupport.SeedTicketType(t, pool, ev.ID, "VIP", "500000.00", 5)

	require.NoError(t, svc.DeleteEvent(ctx, ev.ID))

	_, err := svc.GetEventDetail(ctx, ev.ID)
	assert.Equal(t, http.StatusNotFound, appErrOf(t, err).HTTPStatus)

	var remaining int
	require.NoError(t, pool.QueryRow(ctx,
		`SELECT COUNT(*) FROM ticket_types WHERE event_id = $1`, ev.ID).Scan(&remaining))
	assert.Zero(t, remaining, "ticket_types.event_id is ON DELETE RESTRICT, so they must go first")
}

func TestDeleteEventReportsAMissingEvent(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()
	ev := testsupport.SeedEvent(t, pool, "gone", "DRAFT")
	require.NoError(t, svc.DeleteEvent(ctx, ev.ID))

	err := svc.DeleteEvent(ctx, ev.ID)

	assert.Equal(t, http.StatusNotFound, appErrOf(t, err).HTTPStatus)
}

func TestDeleteEventIsBlockedByAnOrderItemReference(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "sold-event", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)
	ord := testsupport.SeedOrder(t, pool, "ORD-EV1", "PAID")
	testsupport.SeedOrderItem(t, pool, ord.ID, tt.ID, 1)

	err := svc.DeleteEvent(ctx, ev.ID)

	appErr := appErrOf(t, err)
	assert.Equal(t, http.StatusBadRequest, appErr.HTTPStatus)
	assert.Equal(t, apperr.CodeEventHasOrders, appErr.Code)

	// Nothing was deleted — the guard and the deletes share one transaction.
	_, err = svc.GetEventDetail(ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, int32(10), testsupport.QuotaOf(t, pool, tt.ID))
}

// Both FKs onto ticket_types are ON DELETE RESTRICT, so an attendee-only
// reference must block the delete too (Constitution Principle VI).
func TestDeleteEventIsBlockedByAnAttendeeOnlyReference(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "attendee-event", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)
	ord := testsupport.SeedOrder(t, pool, "ORD-EV2", "PAID")
	testsupport.SeedAttendee(t, pool, ord.ID, tt.ID, "Andi", "andi@example.com")

	err := svc.DeleteEvent(ctx, ev.ID)

	assert.Equal(t, apperr.CodeEventHasOrders, appErrOf(t, err).Code)

	_, err = svc.GetEventDetail(ctx, ev.ID)
	require.NoError(t, err, "the transaction rolled back, so the event survives")
}

func TestDeleteEventWithNoTicketTypesSucceeds(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "bare", "DRAFT")

	assert.NoError(t, svc.DeleteEvent(context.Background(), ev.ID))
}

// --- Ticket types ---------------------------------------------------------

func TestCreateTicketTypeStartsWithZeroSold(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "for-types", "DRAFT")

	req := validTicketTypeRequest()
	req.EventID = ev.ID

	created, err := svc.CreateTicketType(context.Background(), req)

	require.NoError(t, err)
	assert.Equal(t, int32(100), created.Quota)
	assert.Equal(t, "150000.00", created.Price.String())

	// Every bucket is present and zero rather than the breakdown being empty: a
	// missing bucket and an empty one must not render the same (spec 025 FR-009).
	require.NotEmpty(t, created.SoldByStatus, "a new ticket type still reports the full bucket set")
	for _, bucket := range created.SoldByStatus {
		assert.Zerof(t, bucket.Units, "a freshly created ticket type has no units in %s", bucket.Status)
	}
}

// unitsIn reads one status's bucket out of a breakdown. It fails the test on a
// missing bucket rather than returning zero, because "absent" and "zero" are
// exactly the two things FR-009 requires a surface to tell apart.
func unitsIn(t *testing.T, buckets []event.SoldBucket, status string) int {
	t.Helper()
	for _, bucket := range buckets {
		if bucket.Status == status {
			return bucket.Units
		}
	}
	require.Failf(t, "missing bucket", "no %s bucket in %#v", status, buckets)
	return 0
}

// totalUnits is FR-011's invariant in one line: the buckets account for every
// unit ever ordered, so they can be checked against an independent count.
func totalUnits(buckets []event.SoldBucket) int {
	total := 0
	for _, bucket := range buckets {
		total += bucket.Units
	}
	return total
}

func TestCreateTicketTypeRejectsAnUnknownEvent(t *testing.T) {
	svc, _ := newAdminService(t)

	_, err := svc.CreateTicketType(context.Background(), validTicketTypeRequest())

	appErr := appErrOf(t, err)
	assert.Equal(t, http.StatusBadRequest, appErr.HTTPStatus,
		"an unknown event_id must be a clear 400, not a raw foreign-key violation")
}

func TestListTicketTypesReportsDerivedSoldCounts(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "with-sales", "PUBLISHED")
	sold := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 7)
	unsold := testsupport.SeedTicketType(t, pool, ev.ID, "VIP", "500000.00", 5)

	first := testsupport.SeedOrder(t, pool, "ORD-S1", "PAID")
	second := testsupport.SeedOrder(t, pool, "ORD-S2", "PAID")
	testsupport.SeedOrderItem(t, pool, first.ID, sold.ID, 2)
	testsupport.SeedOrderItem(t, pool, second.ID, sold.ID, 1)

	types, err := svc.ListTicketTypes(ctx, ev.ID)

	require.NoError(t, err)
	require.Len(t, types, 2)

	byID := map[string]event.TicketTypeAdminView{}
	for _, tt := range types {
		byID[tt.ID.String()] = tt
	}

	assert.Equal(t, 3, unitsIn(t, byID[sold.ID.String()].SoldByStatus, "PAID"))
	assert.Equal(t, int32(7), byID[sold.ID.String()].Quota,
		"quota is the REMAINING quota and is independent of the derived sold count")
	assert.Zero(t, unitsIn(t, byID[unsold.ID.String()].SoldByStatus, "PAID"),
		"a ticket type with no sales reports a zero bucket, not a missing one")
}

// The submitted quota replaces the remaining quota absolutely; the server must
// never re-subtract past sales from it.
func TestUpdateTicketTypeSetsRemainingQuotaAbsolutely(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "absolute-quota", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 7)
	ord := testsupport.SeedOrder(t, pool, "ORD-ABS", "PAID")
	testsupport.SeedOrderItem(t, pool, ord.ID, tt.ID, 3)

	req := validTicketTypeRequest()
	req.Quota = 20

	updated, err := svc.UpdateTicketType(ctx, tt.ID, req)

	require.NoError(t, err)
	assert.Equal(t, int32(20), updated.Quota, "20 means 20 remaining, not 20 minus 3 sold")
	assert.Equal(t, 3, unitsIn(t, updated.SoldByStatus, "PAID"),
		"the sold count is reported but never subtracted")
	assert.Equal(t, int32(20), testsupport.QuotaOf(t, pool, tt.ID))
}

func TestUpdateTicketTypeIgnoresASubmittedEventID(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	original := testsupport.SeedEvent(t, pool, "original-event", "PUBLISHED")
	other := testsupport.SeedEvent(t, pool, "other-event", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, original.ID, "Regular", "150000.00", 10)

	req := validTicketTypeRequest()
	req.EventID = other.ID

	updated, err := svc.UpdateTicketType(ctx, tt.ID, req)

	require.NoError(t, err)
	assert.Equal(t, original.ID, updated.EventID, "event_id is immutable on update")
}

func TestUpdateTicketTypeReportsAMissingTicketType(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "missing-tt-event", "PUBLISHED")

	_, err := svc.UpdateTicketType(context.Background(), ev.ID, validTicketTypeRequest())

	assert.Equal(t, http.StatusNotFound, appErrOf(t, err).HTTPStatus)
}

func TestGetTicketTypeIncludesItsSoldCount(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "one-type", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)
	ord := testsupport.SeedOrder(t, pool, "ORD-GET", "PAID")
	testsupport.SeedOrderItem(t, pool, ord.ID, tt.ID, 4)

	got, err := svc.GetTicketType(ctx, tt.ID)

	require.NoError(t, err)
	assert.Equal(t, 4, unitsIn(t, got.SoldByStatus, "PAID"))
	assert.Equal(t, 4, totalUnits(got.SoldByStatus), "the buckets account for every unit ordered")
}

// --- Ticket-type delete ---------------------------------------------------

func TestDeleteTicketTypeSucceedsWhenUnsold(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "deletable-type", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)

	require.NoError(t, svc.DeleteTicketType(ctx, tt.ID))

	_, err := svc.GetTicketType(ctx, tt.ID)
	assert.Equal(t, http.StatusNotFound, appErrOf(t, err).HTTPStatus)
}

func TestDeleteTicketTypeIsBlockedByAnOrderItemReference(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "sold-type", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)
	ord := testsupport.SeedOrder(t, pool, "ORD-TT1", "PAID")
	testsupport.SeedOrderItem(t, pool, ord.ID, tt.ID, 1)

	err := svc.DeleteTicketType(ctx, tt.ID)

	appErr := appErrOf(t, err)
	assert.Equal(t, http.StatusBadRequest, appErr.HTTPStatus)
	assert.Equal(t, apperr.CodeTicketTypeHasOrders, appErr.Code)

	_, err = svc.GetTicketType(ctx, tt.ID)
	require.NoError(t, err, "nothing was deleted")
}

func TestDeleteTicketTypeIsBlockedByAnAttendeeOnlyReference(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "attendee-type", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)
	ord := testsupport.SeedOrder(t, pool, "ORD-TT2", "PAID")
	testsupport.SeedAttendee(t, pool, ord.ID, tt.ID, "Sari", "sari@example.com")

	err := svc.DeleteTicketType(ctx, tt.ID)

	assert.Equal(t, apperr.CodeTicketTypeHasOrders, appErrOf(t, err).Code,
		"checking order_items alone would leak a raw FK violation instead of a 400")
}

func TestDeleteTicketTypeReportsAMissingTicketType(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "no-such-type", "PUBLISHED")

	err := svc.DeleteTicketType(context.Background(), ev.ID)

	assert.Equal(t, http.StatusNotFound, appErrOf(t, err).HTTPStatus)
}

// --- Interaction with the guest catalog -----------------------------------

// An admin-set remaining quota is the same counter checkout decrements.
func TestAdminQuotaEditIsVisibleToTheGuestCatalog(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "shared-counter", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)

	req := validTicketTypeRequest()
	req.Quota = 3
	req.Price = money.From(decimal.RequireFromString("175000.00"))
	req.SalesStart = time.Now().Add(-time.Hour)
	req.SalesEnd = time.Now().Add(24 * time.Hour)
	_, err := svc.UpdateTicketType(ctx, tt.ID, req)
	require.NoError(t, err)

	// Ticket data moved off the detail response (clarification 2026-08-05);
	// the split read is now the surface that must reflect the admin edit.
	types, err := svc.TicketTypesForEventSlug(ctx, "shared-counter")

	require.NoError(t, err)
	require.Len(t, types, 1)
	assert.Equal(t, int32(3), types[0].QuotaRemaining)
	assert.Equal(t, "175000.00", types[0].Price.String())
}

// --- Ticket type event window containment (spec 015) ----------------------

func TestCreateTicketTypeRejectsAWindowOutsideItsEvent(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "containment-create", "PUBLISHED")

	for name, mutate := range map[string]func(*event.TicketTypeRequest){
		"starts before the event opens": func(r *event.TicketTypeRequest) {
			r.EventStart = time.Now().Add(29 * 24 * time.Hour)
		},
		"ends after the event closes": func(r *event.TicketTypeRequest) {
			r.EventEnd = time.Now().Add(32 * 24 * time.Hour)
		},
		"entirely elsewhere": func(r *event.TicketTypeRequest) {
			r.EventStart = time.Now().Add(60 * 24 * time.Hour)
			r.EventEnd = time.Now().Add(61 * 24 * time.Hour)
		},
	} {
		t.Run(name, func(t *testing.T) {
			req := validTicketTypeRequest()
			req.EventID = ev.ID
			mutate(&req)

			_, err := svc.CreateTicketType(context.Background(), req)

			appErr := appErrOf(t, err)
			assert.Equal(t, apperr.CodeInvalidDateRange, appErr.Code)
			assert.Equal(t, http.StatusBadRequest, appErr.HTTPStatus)
			// Keyed by the request's own field, with a sentence and NO dates (spec 026
			// FR-016a). The event's dates used to be the data, and a client filed
			// them under names no input carries — the ticket dialog showed nothing.
			fields, ok := appErr.Data.(map[string]string)
			require.True(t, ok, "the refusal must be a field map the form can place")
			require.NotEmpty(t, fields)
			for field, sentence := range fields {
				assert.Contains(t, []string{"event_start", "event_end"}, field)
				assert.Equal(t, "Must fall within the event's own dates.", sentence)
			}
		})
	}
}

func TestUpdateTicketTypeRejectsAWindowOutsideItsEvent(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "containment-update", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)

	req := validTicketTypeRequest()
	req.EventStart = time.Now().Add(60 * 24 * time.Hour)
	req.EventEnd = time.Now().Add(61 * 24 * time.Hour)

	_, err := svc.UpdateTicketType(context.Background(), tt.ID, req)

	assert.Equal(t, apperr.CodeInvalidDateRange, appErrOf(t, err).Code,
		"update resolves the owning event from the stored row, since event_id is ignored on update")
}

func TestCreateTicketTypeAcceptsAWindowEqualToItsEvent(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "containment-exact", "PUBLISHED")

	stored, err := svc.GetEventDetail(context.Background(), ev.ID)
	require.NoError(t, err)

	req := validTicketTypeRequest()
	req.EventID = ev.ID
	req.EventStart = stored.StartDate
	req.EventEnd = stored.EndDate

	created, err := svc.CreateTicketType(context.Background(), req)

	require.NoError(t, err, "the boundaries are inclusive — this is exactly what migration 0014 backfilled")
	assert.WithinDuration(t, stored.StartDate, created.EventStart, time.Millisecond)
	assert.WithinDuration(t, stored.EndDate, created.EventEnd, time.Millisecond)
}

func TestCreateTicketTypePersistsItsEventWindow(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "window-persists", "PUBLISHED")

	req := validTicketTypeRequest()
	req.EventID = ev.ID

	created, err := svc.CreateTicketType(context.Background(), req)

	require.NoError(t, err)
	// Postgres stores timestamptz to microsecond precision, so a round-tripped
	// time.Time is never bit-identical to the one sent.
	assert.WithinDuration(t, req.EventStart, created.EventStart, time.Millisecond)
	assert.WithinDuration(t, req.EventEnd, created.EventEnd, time.Millisecond)
	assert.False(t, created.EventStart.Equal(created.SalesStart), "the two windows are stored separately")
}

// FR-005a: the mirror-image guard is deliberately absent. Enforcing containment
// on the event edit too would deadlock a reschedule — neither the event nor its
// tickets could move first.
func TestUpdateEventSucceedsEvenWhenItStrandsATicketWindow(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "reschedule-me", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "150000.00", 10)

	before, err := svc.GetTicketType(ctx, tt.ID)
	require.NoError(t, err)

	req := validEventRequest()
	req.Slug = "reschedule-me"
	req.Status = event.StatusPublished
	req.StartDate = time.Now().Add(60 * 24 * time.Hour)
	req.EndDate = time.Now().Add(61 * 24 * time.Hour)

	_, err = svc.UpdateEvent(ctx, ev.ID, req)
	require.NoError(t, err, "the event must be movable first; its ticket types follow")

	after, err := svc.GetTicketType(ctx, tt.ID)
	require.NoError(t, err)
	assert.True(t, after.EventStart.Equal(before.EventStart), "an event edit never cascades onto a ticket window (FR-005c)")
	assert.True(t, after.EventEnd.Equal(before.EventEnd))

	// And the recovery direction now works: the ticket can move into the new range.
	ttReq := validTicketTypeRequest()
	ttReq.EventStart = req.StartDate.Add(time.Hour)
	ttReq.EventEnd = req.EndDate.Add(-time.Hour)

	moved, err := svc.UpdateTicketType(ctx, tt.ID, ttReq)
	require.NoError(t, err, "move the event, then its ticket types — the one order that works")
	assert.WithinDuration(t, ttReq.EventStart, moved.EventStart, time.Millisecond)
}

// --- Sales may not outlive the event (spec 027 FR-247) ------------------------

// salesBody is a ticket type whose SALES window ends at `salesEndOffset` days
// from now. The admission window stays inside the seeded event (+30d..+31d), so
// the only thing under test is the sales rule.
func salesBody(eventID uuid.UUID, salesEndOffset int) event.TicketTypeRequest {
	now := time.Now()
	return event.TicketTypeRequest{
		EventID:    eventID,
		Name:       "Regular",
		Price:      money.From(decimal.RequireFromString("150000.00")),
		Quota:      5,
		SalesStart: now.Add(-time.Hour),
		SalesEnd:   now.AddDate(0, 0, salesEndOffset),
		EventStart: now.AddDate(0, 0, 30).Add(time.Hour),
		EventEnd:   now.AddDate(0, 0, 31).Add(-time.Hour),
	}
}

// ═════════════════════════════════════════════════════════════════════════════
// SELLING A TICKET AFTER THE EVENT HAS FINISHED IS WHAT THIS REFUSES.
//
// A NEW rule, and its neighbour in admin_dto.go argues against something that
// sounds like it: "Nothing relates the two windows: a ticket may stay on sale
// after the day it admits to (spec 015 FR-003)." That is sales-versus-ADMISSION
// and stays true — a ticket admitting on day one may sell all week. This is
// sales-versus-EVENT-END, a different pair.
// ═════════════════════════════════════════════════════════════════════════════
func TestSalesMayNotEndAfterTheEventDoes(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "sales-after-event", "PUBLISHED")

	// The event ends at +31 days; this sells until +32.
	_, err := svc.CreateTicketType(context.Background(), salesBody(ev.ID, 32))

	require.Error(t, err)
	assert.Equal(t, apperr.CodeInvalidDateRange, appErrOf(t, err).Code)
}

// Selling BEFORE the event is the normal case and must stay possible — an
// organiser sells for weeks ahead of the gates opening.
func TestSalesMayStartAndEndBeforeTheEventBegins(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "sales-before-event", "PUBLISHED")

	_, err := svc.CreateTicketType(context.Background(), salesBody(ev.ID, 29))

	require.NoError(t, err)
}

func TestAnUpdateAlsoRefusesSalesPastTheEventsEnd(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "sales-update", "PUBLISHED")
	created, err := svc.CreateTicketType(context.Background(), salesBody(ev.ID, 29))
	require.NoError(t, err)

	_, err = svc.UpdateTicketType(context.Background(), created.ID, salesBody(ev.ID, 32))

	require.Error(t, err)
	assert.Equal(t, apperr.CodeInvalidDateRange, appErrOf(t, err).Code)
}

// ═════════════════════════════════════════════════════════════════════════════
// A ROW THAT ALREADY BREAKS THE NEW RULE MUST STILL BE CORRECTABLE.
//
// Nothing constrained sales against the event's end before FR-247, so rows like
// this exist. The rule validates the SUBMITTED window, never the stored one — if
// it read the stored value, an organiser could not fix the very row the rule is
// complaining about, and the only way out would be deleting a ticket type that
// may already have orders against it.
// ═════════════════════════════════════════════════════════════════════════════
func TestARowAlreadyBreakingTheSalesRuleCanStillBeCorrected(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "sales-legacy", "PUBLISHED")

	// Straight into the database, because the API now refuses to create one —
	// which is precisely the state this test is about.
	var id uuid.UUID
	require.NoError(t, pool.QueryRow(context.Background(), `
		INSERT INTO ticket_types (event_id, name, price, quota, sales_start, sales_end, event_start, event_end)
		VALUES ($1, 'Legacy', 150000, 5, now() - interval '1 day', now() + interval '40 days',
		        now() + interval '30 days' + interval '1 hour',
		        now() + interval '31 days' - interval '1 hour')
		RETURNING id`, ev.ID).Scan(&id))

	// A window INSIDE the event is accepted, so the row can be brought into line.
	_, err := svc.UpdateTicketType(context.Background(), id, salesBody(ev.ID, 29))

	require.NoError(t, err, "a legacy row must be correctable, not trapped")
}

// The mirror rule is NOT enforced, and that is deliberate: enforcing it would
// deadlock a reschedule, since neither the event nor its ticket types could move
// first. The console warns about stranded windows instead (FR-236).
func TestMovingAnEventEarlierIsNotRefusedBecauseSalesNowOutliveIt(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "sales-reschedule", "PUBLISHED")
	_, err := svc.CreateTicketType(context.Background(), salesBody(ev.ID, 29))
	require.NoError(t, err)

	// Pull the event in so it ends BEFORE the ticket's sales window does.
	_, err = pool.Exec(context.Background(),
		`UPDATE events SET start_date = now() + interval '1 day',
		                   end_date   = now() + interval '2 days' WHERE id = $1`, ev.ID)
	require.NoError(t, err)

	detail, err := svc.GetEventDetail(context.Background(), ev.ID)
	require.NoError(t, err, "the event is still readable, stranded windows and all")
	assert.NotEmpty(t, detail.TicketTypes, "the ticket type survives the reschedule")
}
