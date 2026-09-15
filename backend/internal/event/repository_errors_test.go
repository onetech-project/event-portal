package event_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// The event repository is the only thing in the codebase allowed to read
// events, ticket_types and packages (Principle II), so when it fails, the
// failure is all any other domain ever learns. Every call wraps its driver
// error with what it was attempting; "closed pool" on its own would leave an
// operator with sixty candidate queries and no way to choose between them.
//
// These take storage away and assert the wrap survives. The two failures are
// the two real shapes: a closed pool is shutdown or a drained connection
// budget, a rolled-back transaction is a caller still using a tx it already
// abandoned.

// deadEventRepo returns a repository whose pool has been closed.
func deadEventRepo(t *testing.T) *event.Repository {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := event.NewRepository(pool)
	pool.Close()
	return repo
}

// deadEventTx returns a repository and a transaction already rolled back.
func deadEventTx(t *testing.T) (*event.Repository, pgx.Tx) {
	t.Helper()
	pool := testsupport.RequirePool(t)
	repo := event.NewRepository(pool)

	tx, err := pool.Begin(context.Background())
	require.NoError(t, err)
	require.NoError(t, tx.Rollback(context.Background()))
	return repo, tx
}

func TestEventReadsNameTheirOperationWhenStorageIsGone(t *testing.T) {
	repo := deadEventRepo(t)
	ctx := context.Background()
	id := uuid.New()
	ids := []uuid.UUID{id}

	cases := []struct {
		name string
		want string
		call func() error
	}{
		// --- guest-facing catalog ---
		{"list published events", "list published events", func() error {
			_, err := repo.ListPublishedEvents(ctx)
			return err
		}},
		{"get published event by slug", "get published event by slug", func() error {
			_, err := repo.GetPublishedEventBySlug(ctx, "kickoff")
			return err
		}},
		{"list ticket types by event", "list ticket types", func() error {
			_, err := repo.ListTicketTypesByEventID(ctx, id)
			return err
		}},
		{"check event terms", "check event terms", func() error {
			_, err := repo.EventHasTerms(ctx, id)
			return err
		}},
		{"get event terms", "get event terms", func() error {
			_, err := repo.GetEventTermsByEventID(ctx, id)
			return err
		}},

		// --- admin events ---
		{"count events", "count events", func() error {
			_, err := repo.CountEvents(ctx, event.EventFilter{})
			return err
		}},
		{"list events", "list events", func() error {
			_, err := repo.ListEvents(ctx, httpx.NewPageRequest(1, 20), event.EventFilter{})
			return err
		}},
		{"list event options", "list event options", func() error {
			_, err := repo.ListEventOptions(ctx, nil, nil, nil)
			return err
		}},
		{"get event", "get event", func() error {
			_, err := repo.GetEventByID(ctx, id)
			return err
		}},
		{"create event", "create event", func() error {
			_, err := repo.CreateEvent(ctx, adminEventParams())
			return err
		}},
		{"update event", "update event", func() error {
			_, err := repo.UpdateEvent(ctx, id, adminEventParams())
			return err
		}},

		// --- cross-domain lookups: these answer the order and payment domains,
		// which have no other route to this data. A silent failure here renders
		// blank line labels rather than an error, so the wrap is the only signal.
		{"event ids by ticket type ids", "list event ids for ticket types", func() error {
			_, err := repo.EventIDsByTicketTypeIDs(ctx, ids)
			return err
		}},
		{"ticket type names by ids", "list ticket type names", func() error {
			_, err := repo.TicketTypeNamesByIDs(ctx, ids)
			return err
		}},
		{"ticket type quotas by ids", "list ticket type quotas", func() error {
			_, err := repo.TicketTypeQuotasByIDs(ctx, ids)
			return err
		}},
		{"ticket type displays by ids", "list ticket type displays", func() error {
			_, err := repo.TicketTypeDisplaysByIDs(ctx, ids)
			return err
		}},

		// --- admin ticket types ---
		{"list ticket types admin", "list ticket types", func() error {
			_, err := repo.ListTicketTypesAdmin(ctx, id)
			return err
		}},
		{"get ticket type admin", "get ticket type", func() error {
			_, err := repo.GetTicketTypeAdmin(ctx, id)
			return err
		}},
		{"create ticket type", "create ticket type", func() error {
			_, err := repo.CreateTicketType(ctx, adminTicketTypeParams(id))
			return err
		}},
		{"update ticket type", "update ticket type", func() error {
			_, err := repo.UpdateTicketType(ctx, id, adminTicketTypeParams(id))
			return err
		}},

		// --- packages ---
		{"list packages with availability", "list packages with availability", func() error {
			_, err := repo.ListPackagesWithAvailabilityByEventID(ctx, id)
			return err
		}},
		{"get package availability", "get package availability", func() error {
			_, err := repo.GetPackageAvailability(ctx, id)
			return err
		}},
		{"list package components", "list package components", func() error {
			_, err := repo.ListPackageComponentsByPackageIDs(ctx, ids)
			return err
		}},
		{"get package", "get package", func() error {
			_, err := repo.GetPackageByID(ctx, id)
			return err
		}},
		{"list packages by ticket type", "list packages by ticket type", func() error {
			_, err := repo.ListPackagesByTicketTypeID(ctx, id)
			return err
		}},
		{"list packages by ticket types", "list packages by ticket types", func() error {
			_, err := repo.ListPackagesByTicketTypeIDs(ctx, ids)
			return err
		}},
		{"count packages", "count packages", func() error {
			_, err := repo.CountPackagesByEventID(ctx, id)
			return err
		}},
		{"package displays by ids", "list package displays", func() error {
			_, err := repo.PackageDisplaysByIDs(ctx, ids)
			return err
		}},

		// --- content blocks ---
		{"list activities", "list activities", func() error {
			_, err := repo.ListActivities(ctx, id)
			return err
		}},
		{"create activity", "create activity", func() error {
			_, err := repo.CreateActivity(ctx, id, event.ActivityRequest{Title: "Opening"})
			return err
		}},
		{"update activity", "update activity", func() error {
			_, err := repo.UpdateActivity(ctx, id, id, event.ActivityRequest{Title: "Opening"})
			return err
		}},
		{"delete activity", "delete activity", func() error {
			_, err := repo.DeleteActivity(ctx, id, id)
			return err
		}},
		{"list guest stars", "list guest stars", func() error {
			_, err := repo.ListGuestStars(ctx, id)
			return err
		}},
		{"create guest star", "create guest star", func() error {
			_, err := repo.CreateGuestStar(ctx, id, event.GuestStarRequest{Name: "Nadin"})
			return err
		}},
		{"update guest star", "update guest star", func() error {
			_, err := repo.UpdateGuestStar(ctx, id, id, event.GuestStarRequest{Name: "Nadin"})
			return err
		}},
		{"delete guest star", "delete guest star", func() error {
			_, err := repo.DeleteGuestStar(ctx, id, id)
			return err
		}},
		{"list guidelines", "list guidelines", func() error {
			_, err := repo.ListGuidelines(ctx, id)
			return err
		}},
		{"create guideline", "create guideline", func() error {
			_, err := repo.CreateGuideline(ctx, id, event.GuidelineRequest{Description: "No flash"})
			return err
		}},
		{"update guideline", "update guideline", func() error {
			_, err := repo.UpdateGuideline(ctx, id, id, event.GuidelineRequest{Description: "No flash"})
			return err
		}},
		{"delete guideline", "delete guideline", func() error {
			_, err := repo.DeleteGuideline(ctx, id, id)
			return err
		}},
		{"upsert event terms", "upsert event terms", func() error {
			_, err := repo.UpsertEventTerms(ctx, id, "Be nice.")
			return err
		}},

		// --- social ---
		{"list social platforms", "list social platforms", func() error {
			_, err := repo.ListSocialPlatforms(ctx)
			return err
		}},
		{"create social platform", "create social platform", func() error {
			_, err := repo.CreateSocialPlatform(ctx, event.SocialPlatformRequest{Name: "Bluesky"}, "admin")
			return err
		}},
		{"update social platform", "update social platform", func() error {
			_, err := repo.UpdateSocialPlatform(ctx, 1, event.SocialPlatformRequest{Name: "Bluesky"}, nil)
			return err
		}},
		{"set social platform active", "set social platform active", func() error {
			_, err := repo.SetSocialPlatformActive(ctx, 1, false, nil)
			return err
		}},
		{"list event social links", "list event social links", func() error {
			_, err := repo.ListEventSocialLinks(ctx, id)
			return err
		}},
		{"create event social link", "create event social link", func() error {
			_, err := repo.CreateEventSocialLink(ctx, id,
				event.SocialLinkRequest{PlatformID: 1, URL: "https://example.com"}, nil)
			return err
		}},
		{"update event social link", "update event social link", func() error {
			_, err := repo.UpdateEventSocialLink(ctx, id, id,
				event.SocialLinkRequest{PlatformID: 1, URL: "https://example.com"}, nil)
			return err
		}},
		{"delete event social link", "delete event social link", func() error {
			_, err := repo.DeleteEventSocialLink(ctx, id, id)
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

func TestEventTransactionalCallsNameTheirOperationWhenTheTxIsGone(t *testing.T) {
	repo, tx := deadEventTx(t)
	ctx := context.Background()
	id := uuid.New()

	cases := []struct {
		name string
		want string
		call func() error
	}{
		{"get ticket type by id", "get ticket type", func() error {
			_, err := repo.GetTicketTypeByID(ctx, tx, id)
			return err
		}},
		// The quota pair is the hot path of every checkout. A deduction that
		// failed for an unnameable reason is indistinguishable from one that
		// was refused for lack of quota, which is a very different incident.
		{"deduct quota", "deduct quota", func() error {
			return repo.CheckAndDeductQuota(ctx, tx, id, 1)
		}},
		{"restore quota", "restore quota", func() error {
			return repo.RestoreQuota(ctx, tx, id, 1)
		}},
		{"list ticket type ids", "list ticket type ids", func() error {
			_, err := repo.ListTicketTypeIDsByEventID(ctx, tx, id)
			return err
		}},
		{"delete ticket types", "delete ticket types", func() error {
			return repo.DeleteTicketTypesByEventID(ctx, tx, id)
		}},
		{"delete event", "delete event", func() error {
			_, err := repo.DeleteEvent(ctx, tx, id)
			return err
		}},
		{"delete ticket type", "delete ticket type", func() error {
			_, err := repo.DeleteTicketType(ctx, tx, id)
			return err
		}},
		{"package for checkout", "package for checkout", func() error {
			_, err := repo.PackageForCheckout(ctx, tx, id)
			return err
		}},
		{"create package", "create package", func() error {
			_, err := repo.CreatePackage(ctx, tx, adminPackageParams(id))
			return err
		}},
		{"update package", "update package", func() error {
			_, err := repo.UpdatePackage(ctx, tx, id, adminPackageParams(id))
			return err
		}},
		{"replace package components", "replace package components", func() error {
			return repo.ReplacePackageComponents(ctx, tx, id, id,
				[]event.AdminPackageComponentParams{{TicketTypeID: id, QuantityPerUnit: 1}})
		}},
		{"delete package", "delete package", func() error {
			_, err := repo.DeletePackage(ctx, tx, id)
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

// WithTx returns a repository bound to the caller's transaction rather than
// mutating the receiver. Sharing one repository between a transactional and a
// pool-scoped caller is the normal arrangement, so a WithTx that rebound in
// place would silently pull unrelated reads into somebody else's transaction.
func TestWithTxReturnsABoundCopyAndLeavesTheOriginalOnThePool(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := event.NewRepository(pool)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "with-tx", "PUBLISHED")

	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	bound := repo.WithTx(tx)
	require.NotSame(t, repo, bound, "WithTx yields a copy, it does not rebind in place")

	// The bound copy reads inside the transaction.
	fromTx, err := bound.GetPublishedEventBySlug(ctx, ev.Slug)
	require.NoError(t, err)
	assert.Equal(t, ev.ID, fromTx.ID)

	require.NoError(t, tx.Rollback(ctx))

	// The bound copy is now dead, but the original never joined the
	// transaction and still answers from the pool.
	_, err = bound.GetPublishedEventBySlug(ctx, ev.Slug)
	require.Error(t, err, "the copy was tied to the transaction that just ended")

	fromPool, err := repo.GetPublishedEventBySlug(ctx, ev.Slug)
	require.NoError(t, err, "the original was never bound and outlives the transaction")
	assert.Equal(t, ev.ID, fromPool.ID)
}

// --- params -----------------------------------------------------------------

func adminEventParams() event.AdminEventParams {
	return event.AdminEventParams{
		Name:      "Kickoff",
		Slug:      "kickoff",
		Venue:     "Balai Kota",
		Address:   "Jl. Merdeka 1",
		StartDate: time.Now().Add(24 * time.Hour),
		EndDate:   time.Now().Add(48 * time.Hour),
		Status:    "DRAFT",
	}
}

func adminTicketTypeParams(eventID uuid.UUID) event.AdminTicketTypeParams {
	now := time.Now()
	return event.AdminTicketTypeParams{
		EventID:    eventID,
		Name:       "Regular",
		Price:      decimal.RequireFromString("150000.00"),
		Quota:      10,
		SalesStart: now,
		SalesEnd:   now.Add(24 * time.Hour),
		EventStart: now.Add(48 * time.Hour),
		EventEnd:   now.Add(72 * time.Hour),
		IsVisible:  true,
	}
}

func adminPackageParams(eventID uuid.UUID) event.AdminPackageParams {
	now := time.Now()
	return event.AdminPackageParams{
		EventID:    eventID,
		Name:       "Bundle",
		Price:      decimal.RequireFromString("250000.00"),
		SalesStart: now,
		SalesEnd:   now.Add(24 * time.Hour),
		IsActive:   true,
	}
}
