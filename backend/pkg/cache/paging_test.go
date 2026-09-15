package cache

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

// Paging joins the fingerprint, not the family and not the scope. That split is
// what keeps spec 021 inside Constitution Principle VII without an amendment: a
// page is a filtered variant of a list already on the closed surface list, so
// the surface count does not change and no page number can reach a metric label.

func TestDifferentPagesTakeDifferentKeys(t *testing.T) {
	// The failure this pins is invisible without a cache: identical keys would
	// serve page 1's rows for every page, and only when caching is enabled.
	id := uuid.New()
	paid := "PAID"

	seen := map[string]bool{}
	for _, k := range []Key{
		OrdersAdminKey(&paid, &id, nil, Paging{Page: 1, Size: 20}),
		OrdersAdminKey(&paid, &id, nil, Paging{Page: 2, Size: 20}),
		OrdersAdminKey(&paid, &id, nil, Paging{Page: 1, Size: 50}),
		OrdersAdminKey(&paid, &id, nil, Paging{Page: 2, Size: 50}),
		AttendeesAdminKey(AttendeesAdminFilter{OrderID: &id, EventID: nil, Search: nil}, Paging{Page: 1, Size: 20}),
		AttendeesAdminKey(AttendeesAdminFilter{OrderID: &id, EventID: nil, Search: nil}, Paging{Page: 2, Size: 20}),
		EventsAdminKey(nil, nil, Paging{Page: 1, Size: 20}),
		EventsAdminKey(nil, nil, Paging{Page: 2, Size: 20}),
		EventsAdminKey(nil, nil, Paging{Page: 1, Size: 100}),
	} {
		p := k.EntryPrefix()
		require.False(t, seen[p], "collision on %s", p)
		seen[p] = true
	}
}

func TestPagingRendersInAFixedOrderAfterTheFilters(t *testing.T) {
	id := uuid.MustParse("11111111-2222-3333-4444-555555555555")
	paid := "PAID"

	require.Equal(t,
		"list:orders_admin:st=PAID:ev="+id.String()+":q=_:p=3:n=50:g",
		OrdersAdminKey(&paid, &id, nil, Paging{Page: 3, Size: 50}).EntryPrefix())

	require.Equal(t,
		"list:attendees_admin:or="+id.String()+":ev=_:q=_:kind=_:st=_:by=_:from=_:to=_:p=2:n=20:g",
		AttendeesAdminKey(AttendeesAdminFilter{OrderID: &id, EventID: nil, Search: nil}, Paging{Page: 2, Size: 20}).EntryPrefix())

	// The event list gained a status filter and a search box (spec 027 FR-240),
	// so its key carries them like the two above — filters first, paging last.
	// An absent filter still renders "_", so an unfiltered read cannot share a
	// key with a filtered one.
	require.Equal(t,
		"list:events_admin:st=_:q=_:p=4:n=100:g",
		EventsAdminKey(nil, nil, Paging{Page: 4, Size: 100}).EntryPrefix())

	draft := "DRAFT"
	require.Equal(t,
		"list:events_admin:st=DRAFT:q=_:p=1:n=20:g",
		EventsAdminKey(&draft, nil, Paging{Page: 1, Size: 20}).EntryPrefix())
}

func TestPagedKeysAreStable(t *testing.T) {
	id := uuid.New()
	paid := "PAID"
	pg := Paging{Page: 7, Size: 50}
	for i := 0; i < 50; i++ {
		require.Equal(t,
			OrdersAdminKey(&paid, &id, nil, pg).EntryPrefix(),
			OrdersAdminKey(&paid, &id, nil, pg).EntryPrefix())
	}
}

func TestPagingDoesNotChangeTheScope(t *testing.T) {
	// If paging reached the scope, one write would have to know which pages were
	// warm in order to invalidate them. It must not.
	id := uuid.New()
	require.Equal(t, Orders(), OrdersAdminKey(nil, nil, nil, Paging{Page: 9, Size: 50}).Scope)
	require.Equal(t, Orders(), AttendeesAdminKey(AttendeesAdminFilter{OrderID: nil, EventID: &id, Search: nil}, Paging{Page: 9, Size: 50}).Scope)
	require.Equal(t, Events(), EventsAdminKey(nil, nil, Paging{Page: 9, Size: 50}).Scope)
}

func TestPagingDoesNotChangeTheFamily(t *testing.T) {
	// Family is the Prometheus label. A page number reaching it would make the
	// label set unbounded.
	require.Equal(t, FamilyOrdersAdmin, OrdersAdminKey(nil, nil, nil, Paging{Page: 9, Size: 50}).Family)
	require.Equal(t, FamilyAttendeesAdmin, AttendeesAdminKey(AttendeesAdminFilter{OrderID: nil, EventID: nil, Search: nil}, Paging{Page: 9, Size: 50}).Family)
	require.Equal(t, FamilyEventsAdmin, EventsAdminKey(nil, nil, Paging{Page: 9, Size: 50}).Family)
}

func TestOneBumpInvalidatesEveryPageOfEveryVariant(t *testing.T) {
	c, _ := newTestCache(t)
	ctx := context.Background()

	id := uuid.New()
	paid := "PAID"
	variants := []Key{
		OrdersAdminKey(nil, nil, nil, Paging{Page: 1, Size: 20}),
		OrdersAdminKey(nil, nil, nil, Paging{Page: 2, Size: 20}),
		OrdersAdminKey(&paid, &id, nil, Paging{Page: 3, Size: 50}),
		OrdersAdminKey(&paid, &id, nil, Paging{Page: 1, Size: 100}),
		AttendeesAdminKey(AttendeesAdminFilter{OrderID: nil, EventID: &id, Search: nil}, Paging{Page: 4, Size: 20}),
	}
	for _, k := range variants {
		require.NoError(t, c.Set(ctx, k, []byte(`{"items":[]}`)))
	}
	for _, k := range variants {
		_, ok, _ := c.Get(ctx, k)
		require.True(t, ok, "precondition: every page warm")
	}

	// One INCR, whatever the page count. This is the property that lets paging
	// multiply the entry count without multiplying the invalidation work.
	require.NoError(t, c.Invalidate(ctx, Orders()))

	for _, k := range variants {
		_, ok, _ := c.Get(ctx, k)
		require.False(t, ok, "page %s must be invalidated", k.EntryPrefix())
	}
}

func TestEventPagesAreInvalidatedByTheEventsScope(t *testing.T) {
	c, _ := newTestCache(t)
	ctx := context.Background()

	pages := []Key{
		EventsAdminKey(nil, nil, Paging{Page: 1, Size: 20}),
		EventsAdminKey(nil, nil, Paging{Page: 2, Size: 20}),
		EventsAdminKey(nil, nil, Paging{Page: 1, Size: 100}),
	}
	for _, k := range pages {
		require.NoError(t, c.Set(ctx, k, []byte(`{"items":[]}`)))
	}

	require.NoError(t, c.Invalidate(ctx, Events()))

	for _, k := range pages {
		_, ok, _ := c.Get(ctx, k)
		require.False(t, ok, "page %s must be invalidated", k.EntryPrefix())
	}
}
