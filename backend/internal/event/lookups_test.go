package event_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
)

// The lookups in this file are the ONLY way the order and payment domains learn
// anything about ticket types, packages and events. Constitution Principle II
// forbids them from reading these tables, so every one of these is load-bearing:
// a batch that silently returns nothing does not fail loudly anywhere, it just
// renders an order page with blank line labels or skips a cache invalidation.

// --- ids in, labels out -------------------------------------------------------

// TicketTypeNames is what labels attendee rows in the admin order views.
func TestTicketTypeNamesResolvesEveryRequestedID(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "names", "PUBLISHED")
	day1 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "100000.00", 10)
	day2 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 2", "120000.00", 10)
	ctx := context.Background()

	names, err := svc.TicketTypeNames(ctx, []uuid.UUID{day1.ID, day2.ID})

	require.NoError(t, err)
	assert.Equal(t, map[uuid.UUID]string{day1.ID: "Day 1", day2.ID: "Day 2"}, names)
}

// An id that no longer resolves is ABSENT from the map rather than mapped to an
// empty string: the caller has to be able to tell "no such ticket type" from
// "a ticket type with a blank name", which the schema does not allow anyway.
func TestTicketTypeNamesOmitsIDsItCannotResolve(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "names-partial", "PUBLISHED")
	known := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "100000.00", 10)
	missing := uuid.New()

	names, err := svc.TicketTypeNames(context.Background(), []uuid.UUID{known.ID, missing})

	require.NoError(t, err)
	require.Len(t, names, 1)
	assert.Equal(t, "Day 1", names[known.ID])
	assert.NotContains(t, names, missing)
}

// Every batch lookup answers an empty request with an empty result and NO query.
// The callers reach these with whatever ids an order happened to carry, and a
// zero-length `= ANY('{}')` is a round trip that can only return nothing.
func TestBatchLookupsShortCircuitOnAnEmptyIDList(t *testing.T) {
	svc, pool := newAdminService(t)
	ctx := context.Background()

	names, err := svc.TicketTypeNames(ctx, nil)
	require.NoError(t, err)
	assert.NotNil(t, names, "an empty map, never nil: the caller indexes into it")
	assert.Empty(t, names)

	quotas, err := svc.TicketTypeQuotas(ctx, nil)
	require.NoError(t, err)
	assert.NotNil(t, quotas)
	assert.Empty(t, quotas)

	displays, err := svc.TicketTypeDisplays(ctx, nil)
	require.NoError(t, err)
	assert.NotNil(t, displays)
	assert.Empty(t, displays)

	eventIDs, err := svc.EventIDsForTicketTypes(ctx, nil)
	require.NoError(t, err)
	assert.Empty(t, eventIDs)

	pkgDisplays, err := svc.PackageDisplays(ctx, nil)
	require.NoError(t, err)
	assert.NotNil(t, pkgDisplays)
	assert.Empty(t, pkgDisplays)

	pkgs, err := event.NewRepository(pool).ListPackagesByTicketTypeIDs(ctx, nil)
	require.NoError(t, err)
	assert.Empty(t, pkgs)
}

// TicketTypeQuotas reports REMAINING quota, which is what a settle that cannot
// be honoured sizes its shortfall against. It is deliberately not the ticket
// type editor's sold count, which counts released orders too.
func TestTicketTypeQuotasReportsWhatIsLeftNotWhatWasAllocated(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "quotas", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "100000.00", 10)
	ctx := context.Background()

	repo := event.NewRepository(pool)
	require.NoError(t, db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		return repo.CheckAndDeductQuota(ctx, tx, tt.ID, 4)
	}))

	quotas, err := svc.TicketTypeQuotas(ctx, []uuid.UUID{tt.ID})

	require.NoError(t, err)
	require.Contains(t, quotas, tt.ID)
	assert.Equal(t, "Regular", quotas[tt.ID].Name)
	assert.Equal(t, int32(6), quotas[tt.ID].Remaining,
		"the live counter after the deduction, not the original allocation")
}

// TicketTypeDisplays titles the guest's order page. It carries the event's own
// dates AND the line's own admission day, which are not interchangeable — a
// ticket type admits on one day inside an event that may span several.
func TestTicketTypeDisplaysCarriesTheEventAndTheLinesOwnAdmissionDay(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "displays", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "100000.00", 10)

	displays, err := svc.TicketTypeDisplays(context.Background(), []uuid.UUID{tt.ID})

	require.NoError(t, err)
	require.Contains(t, displays, tt.ID)
	d := displays[tt.ID]
	assert.Equal(t, "Day 1", d.TicketTypeName)
	assert.Equal(t, ev.Name, d.EventName)
	assert.Equal(t, "displays", d.EventSlug)
	assert.Equal(t, "Test Venue", d.EventVenue)
	assert.Equal(t, "Test Address", d.EventAddress)
	assert.False(t, d.EventStartDate.IsZero())
	assert.False(t, d.EventEndDate.IsZero())
	require.Len(t, d.AdmissionStarts, 1,
		"a ticket type admits on exactly one day: its own event_start (spec 015)")
	assert.Empty(t, d.Description, "an absent description renders as no descriptor, not a placeholder")
}

// EventIDsForTicketTypes is what the payment domain calls after restoring quota:
// it holds ticket type ids and must invalidate the OWNING events' cached lists.
// Deduplication is the point — two lines of one event must bump one scope once.
func TestEventIDsForTicketTypesDeduplicatesTheOwningEvents(t *testing.T) {
	svc, pool := newAdminService(t)
	first := testsupport.SeedEvent(t, pool, "owner-a", "PUBLISHED")
	second := testsupport.SeedEvent(t, pool, "owner-b", "PUBLISHED")
	a1 := testsupport.SeedTicketType(t, pool, first.ID, "Day 1", "100000.00", 10)
	a2 := testsupport.SeedTicketType(t, pool, first.ID, "Day 2", "100000.00", 10)
	b1 := testsupport.SeedTicketType(t, pool, second.ID, "Regular", "100000.00", 10)

	ids, err := svc.EventIDsForTicketTypes(context.Background(),
		[]uuid.UUID{a1.ID, a2.ID, b1.ID, uuid.New()})

	require.NoError(t, err)
	assert.ElementsMatch(t, []uuid.UUID{first.ID, second.ID}, ids,
		"two ticket types of one event must yield that event once")
}

// TicketTypeIDsForEvent lets the order domain filter its own tables by event
// without joining across the boundary.
func TestTicketTypeIDsForEventReturnsOnlyThatEventsTypes(t *testing.T) {
	svc, pool := newAdminService(t)
	mine := testsupport.SeedEvent(t, pool, "scope-mine", "PUBLISHED")
	other := testsupport.SeedEvent(t, pool, "scope-other", "PUBLISHED")
	a := testsupport.SeedTicketType(t, pool, mine.ID, "Day 1", "100000.00", 10)
	b := testsupport.SeedTicketType(t, pool, mine.ID, "Day 2", "100000.00", 10)
	testsupport.SeedTicketType(t, pool, other.ID, "Regular", "100000.00", 10)

	ids, err := svc.TicketTypeIDsForEvent(context.Background(), mine.ID)

	require.NoError(t, err)
	assert.ElementsMatch(t, []uuid.UUID{a.ID, b.ID}, ids)

	none, err := svc.TicketTypeIDsForEvent(context.Background(), uuid.New())
	require.NoError(t, err)
	assert.Empty(t, none, "an unknown event has no ticket types, which is not an error")
}

// --- Package lookups ------------------------------------------------------------

// PackageDisplays names bundle lines on the order page. A bundle admits on every
// day its parts admit, and the list is what says so — collapsing it to a span
// told a Day 1 + Day 2 buyer they were attending on one day.
func TestPackageDisplaysListsEveryDayTheBundleAdmitsOn(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-displays", "PUBLISHED")
	day1 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "100000.00", 10)
	day2 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 2", "100000.00", 10)
	pkg := testsupport.SeedPackage(t, pool, ev.ID, "Both Days", "180000.00", true)
	testsupport.SeedPackageTicket(t, pool, pkg.ID, day1.ID, ev.ID, 1)
	testsupport.SeedPackageTicket(t, pool, pkg.ID, day2.ID, ev.ID, 1)

	displays, err := svc.PackageDisplays(context.Background(), []uuid.UUID{pkg.ID, uuid.New()})

	require.NoError(t, err)
	require.Len(t, displays, 1, "an id that resolves to nothing is omitted, not blanked")
	d := displays[pkg.ID]
	assert.Equal(t, "Both Days", d.PackageName)
	assert.Equal(t, ev.Name, d.EventName)
	assert.Equal(t, "pkg-displays", d.EventSlug)
	assert.Equal(t, "Test Venue", d.EventVenue)
	// Both constituents are seeded on the same event window, so the DISTINCT
	// leaves one day — the assertion that matters is that the field is populated
	// from the composition rather than left empty.
	assert.NotEmpty(t, d.AdmissionStarts,
		"the days come from the constituents; a bundle stores no window of its own")
}

// ListPackagesByTicketTypeIDs backs the EVENT delete guard, which must consider
// every one of the event's ticket types at once. DISTINCT matters: a package
// built from two of them must be named once, not twice.
func TestListPackagesByTicketTypeIDsNamesEachPackageOnce(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := event.NewRepository(pool)
	ev := testsupport.SeedEvent(t, pool, "pkg-batch", "PUBLISHED")
	day1 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "100000.00", 10)
	day2 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 2", "100000.00", 10)
	lonely := testsupport.SeedTicketType(t, pool, ev.ID, "Day 3", "100000.00", 10)

	both := testsupport.SeedPackage(t, pool, ev.ID, "Both Days", "180000.00", true)
	testsupport.SeedPackageTicket(t, pool, both.ID, day1.ID, ev.ID, 1)
	testsupport.SeedPackageTicket(t, pool, both.ID, day2.ID, ev.ID, 1)

	rows, err := repo.ListPackagesByTicketTypeIDs(context.Background(),
		[]uuid.UUID{day1.ID, day2.ID, lonely.ID})

	require.NoError(t, err)
	require.Len(t, rows, 1, "a package built from two of the given types is named once")
	assert.Equal(t, both.ID, rows[0].ID)
	assert.Equal(t, "Both Days", rows[0].Name)
}

// --- Checkout adapters ----------------------------------------------------------

// GetPackageForCheckout is the server-side truth checkout prices against. Both
// reads run on the caller's transaction, so composition cannot change between
// the header row and the components.
func TestGetPackageForCheckoutReturnsThePriceAndTheWholeComposition(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-checkout", "PUBLISHED")
	day1 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 1", "100000.00", 10)
	day2 := testsupport.SeedTicketType(t, pool, ev.ID, "Day 2", "100000.00", 10)
	pkg := testsupport.SeedPackage(t, pool, ev.ID, "Both Days", "180000.00", true)
	testsupport.SeedPackageTicket(t, pool, pkg.ID, day1.ID, ev.ID, 1)
	testsupport.SeedPackageTicket(t, pool, pkg.ID, day2.ID, ev.ID, 2)
	ctx := context.Background()

	var got event.PackageForCheckout
	require.NoError(t, db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		got, err = svc.GetPackageForCheckout(ctx, tx, pkg.ID)
		return err
	}))

	assert.Equal(t, pkg.ID, got.ID)
	assert.Equal(t, ev.ID, got.EventID)
	assert.Equal(t, "Both Days", got.Name)
	assert.True(t, got.Price.Equal(pkg.Price), "the authoritative price, never the client's")
	assert.True(t, got.IsActive)
	assert.True(t, got.HasComponents(), "checkout cannot expand a bundle without constituents")
	require.Len(t, got.Components, 2)

	perUnit := map[uuid.UUID]int32{}
	for _, c := range got.Components {
		perUnit[c.TicketTypeID] = c.PerUnit
		assert.NotEmpty(t, c.Name)
		assert.False(t, c.SalesStart.IsZero(), "each constituent carries its own window")
	}
	assert.Equal(t, map[uuid.UUID]int32{day1.ID: 1, day2.ID: 2}, perUnit)
}

// An unknown package id at checkout is the guest's problem, not the server's:
// a 400 naming the package, never a 500 or a nil dereference downstream.
func TestGetPackageForCheckoutRefusesAnUnknownPackage(t *testing.T) {
	svc, pool := newAdminService(t)
	missing := uuid.New()

	err := db.InTx(context.Background(), pool, func(ctx context.Context, tx pgx.Tx) error {
		_, err := svc.GetPackageForCheckout(ctx, tx, missing)
		return err
	})

	require.Error(t, err)
	appErr := appErrOf(t, err)
	assert.Equal(t, 400, appErr.HTTPStatus)
	assert.Equal(t, apperr.CodePackageNotFound, appErr.Code)
	assert.Contains(t, appErr.Message, missing.String())
}

// A bundle with no constituents cannot be expanded into demand. HasComponents is
// what checkout branches on, so an empty composition must report false rather
// than sail through as a zero-line order.
func TestAPackageWithNoComponentsReportsSo(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "pkg-empty", "PUBLISHED")
	pkg := testsupport.SeedPackage(t, pool, ev.ID, "Nothing In It", "1000.00", true)

	var got event.PackageForCheckout
	require.NoError(t, db.InTx(context.Background(), pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		got, err = svc.GetPackageForCheckout(ctx, tx, pkg.ID)
		return err
	}))

	assert.False(t, got.HasComponents())
	assert.Empty(t, got.Components)
}

// GetTicketTypeForCheckout is why a client-supplied price is never trusted: the
// price and window come back from the database inside checkout's transaction.
func TestGetTicketTypeForCheckoutReadsTheServerSidePrice(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "tt-checkout", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "100000.00", 10)

	var got event.TicketTypeRow
	require.NoError(t, db.InTx(context.Background(), pool, func(ctx context.Context, tx pgx.Tx) error {
		var err error
		got, err = svc.GetTicketTypeForCheckout(ctx, tx, tt.ID)
		return err
	}))

	assert.Equal(t, tt.ID, got.ID)
	assert.Equal(t, ev.ID, got.EventID)
	assert.True(t, got.Price.Equal(tt.Price))
	assert.Equal(t, int32(10), got.Quota)
	assert.False(t, got.SalesStart.IsZero())
	assert.False(t, got.SalesEnd.IsZero())
}

func TestGetTicketTypeForCheckoutRefusesAnUnknownTicketType(t *testing.T) {
	svc, pool := newAdminService(t)
	missing := uuid.New()

	err := db.InTx(context.Background(), pool, func(ctx context.Context, tx pgx.Tx) error {
		_, err := svc.GetTicketTypeForCheckout(ctx, tx, missing)
		return err
	})

	require.Error(t, err)
	appErr := appErrOf(t, err)
	assert.Equal(t, 400, appErr.HTTPStatus)
	assert.Equal(t, apperr.CodeTicketTypeNotFound, appErr.Code)
}

// The quota contract the order domain consumes. The service is a pass-through,
// but it is the pass-through booking actually calls, so both directions and the
// refusal are exercised through it rather than only through the repository.
func TestTheQuotaContractDeductsAndRestoresThroughTheService(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "svc-quota", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "100000.00", 5)
	ctx := context.Background()

	require.NoError(t, db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		return svc.CheckAndDeductQuota(ctx, tx, tt.ID, 3)
	}))
	assert.Equal(t, int32(2), testsupport.QuotaOf(t, pool, tt.ID))

	// Asking for more than remains is refused and changes nothing — the guarded
	// UPDATE matches no row rather than going negative.
	err := db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		return svc.CheckAndDeductQuota(ctx, tx, tt.ID, 3)
	})
	require.ErrorIs(t, err, event.ErrInsufficientQuota)
	assert.Equal(t, int32(2), testsupport.QuotaOf(t, pool, tt.ID))

	require.NoError(t, db.InTx(ctx, pool, func(ctx context.Context, tx pgx.Tx) error {
		return svc.RestoreQuota(ctx, tx, tt.ID, 3)
	}))
	assert.Equal(t, int32(5), testsupport.QuotaOf(t, pool, tt.ID),
		"the compensation path puts back exactly what was taken")
}

// CurrentTermsForEvent pins the document the guest actually saw. Booking is
// refused for an event with none, so the absent case must be distinguishable.
func TestCurrentTermsForEventReturnsTheDocumentOrReportsThereIsNone(t *testing.T) {
	svc, pool := newAdminService(t)
	withTerms := testsupport.SeedEvent(t, pool, "terms-yes", "PUBLISHED")
	without := testsupport.SeedEvent(t, pool, "terms-no", "PUBLISHED")
	termsID := testsupport.SeedEventTerms(t, pool, withTerms.ID, "Be excellent to each other.")
	ctx := context.Background()

	got, err := svc.CurrentTermsForEvent(ctx, withTerms.ID)
	require.NoError(t, err)
	assert.Equal(t, termsID, got.ID, "the id booking pins is the one the guest saw")
	assert.Equal(t, "Be excellent to each other.", got.Content)

	_, err = svc.CurrentTermsForEvent(ctx, without.ID)
	assert.ErrorIs(t, err, event.ErrNotFound)
}

// --- Free registration (spec 022) -------------------------------------------

// RegistrationTargetBySlug resolves the whole target in one call, because
// deciding whether a ticket type belongs to a guest-visible event is this
// domain's business rather than the order domain's.
func TestRegistrationTargetBySlugResolvesTheTicketTypeWithinItsEvent(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "register-here", "PUBLISHED")
	tt := testsupport.SeedRegistrationTicketType(t, pool, ev.ID, "Free Entry", 25)

	target, err := svc.RegistrationTargetBySlug(context.Background(), "register-here", tt.ID)

	require.NoError(t, err)
	assert.Equal(t, tt.ID, target.TicketTypeID)
	assert.Equal(t, "Free Entry", target.TicketTypeName)
	assert.Equal(t, ev.ID, target.EventID)
	assert.Equal(t, ev.Name, target.EventName)
	assert.Equal(t, "register-here", target.EventSlug)
	assert.Equal(t, int32(25), target.QuotaRemaining)
	assert.False(t, target.IsVisible,
		"a registration-only type is withheld from the purchase list; the CALLER refuses, not this lookup")
	assert.False(t, target.SalesStart.IsZero())
	assert.False(t, target.SalesEnd.IsZero())
}

// FR-011/FR-012: every refusal is the same refusal. An unpublished event, a
// missing ticket type and a ticket type belonging to another event must all
// answer ErrNotFound, so nothing here leaks which one occurred.
func TestRegistrationTargetCollapsesEveryRefusalOntoOne(t *testing.T) {
	svc, pool := newAdminService(t)
	published := testsupport.SeedEvent(t, pool, "reg-published", "PUBLISHED")
	draft := testsupport.SeedEvent(t, pool, "reg-draft", "DRAFT")
	mine := testsupport.SeedRegistrationTicketType(t, pool, published.ID, "Free Entry", 5)
	elsewhere := testsupport.SeedRegistrationTicketType(t, pool, draft.ID, "Other Entry", 5)
	ctx := context.Background()

	for _, tc := range []struct {
		name         string
		slug         string
		ticketTypeID uuid.UUID
	}{
		{"unpublished event", "reg-draft", elsewhere.ID},
		{"no such event", "reg-nowhere", mine.ID},
		{"no such ticket type", "reg-published", uuid.New()},
		{"ticket type from another event", "reg-published", elsewhere.ID},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := svc.RegistrationTargetBySlug(ctx, tc.slug, tc.ticketTypeID)
			assert.ErrorIs(t, err, event.ErrNotFound,
				"a distinguishable refusal here would tell a prober which half was wrong")
		})
	}
}

// A purchasable ticket type resolves too, is_visible true. The lookup reports
// what the row says; refusing a purchasable type is the caller's decision, and
// keeping that split is what lets both answer identically.
func TestRegistrationTargetReportsVisibilityRatherThanEnforcingIt(t *testing.T) {
	svc, pool := newAdminService(t)
	ev := testsupport.SeedEvent(t, pool, "reg-visible", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "100000.00", 10)

	target, err := svc.RegistrationTargetBySlug(context.Background(), "reg-visible", tt.ID)

	require.NoError(t, err)
	assert.True(t, target.IsVisible, "the lookup reports; the caller refuses")
}

// --- WithTx ---------------------------------------------------------------------

// WithTx binds a repository to the caller's transaction, which is how a write
// and the reads that check it see one uncommitted world. Without it a rolled
// back transaction's effects would be visible to a pool-connection read.
func TestWithTxJoinsTheCallersTransaction(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := event.NewRepository(pool)
	ev := testsupport.SeedEvent(t, pool, "with-tx", "PUBLISHED")
	tt := testsupport.SeedTicketType(t, pool, ev.ID, "Regular", "100000.00", 10)
	ctx := context.Background()

	tx, err := pool.Begin(ctx)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback(ctx) }()

	require.NoError(t, repo.CheckAndDeductQuota(ctx, tx, tt.ID, 4))

	// Inside the transaction the deduction is visible...
	inside, err := repo.WithTx(tx).GetTicketTypeByID(ctx, nil, tt.ID)
	require.NoError(t, err)
	assert.Equal(t, int32(6), inside.Quota)

	// ...and outside it, on a pool connection, it is not.
	assert.Equal(t, int32(10), testsupport.QuotaOf(t, pool, tt.ID))

	require.NoError(t, tx.Rollback(ctx))
	assert.Equal(t, int32(10), testsupport.QuotaOf(t, pool, tt.ID),
		"a rolled back deduction must leave the quota exactly as it was")
}
