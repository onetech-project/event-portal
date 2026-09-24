package event_test

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
An outage costs an image, never a page (spec 032 US4, FR-011, FR-018).

Signing is local and cannot fail because the store is down — but it can fail,
and the lookup behind it can fail, and the store can be switched off. Every one
of those must leave the read whole: the logo absent, the banner back on its text
column, and no error returned to a guest.
*/

// failingLinks signs nothing.
type failingLinks struct{}

func (failingLinks) Link(context.Context, string) (string, bool, error) {
	return "", false, errors.New("signer refused")
}

func (failingLinks) Links(context.Context, []string) (map[string]string, error) {
	return map[string]string{}, errors.New("signer refused")
}

func TestASignerThatFailsLeavesEveryReadWhole(t *testing.T) {
	pool := testsupport.RequirePool(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "degrade-signing", "PUBLISHED")
	svc := event.NewService(pool, event.NewRepository(pool), order.NewRepository(pool),
		testsupport.DiscardLogger()).
		WithBrandAssets(&countingBrandAssets{
			banners: map[uuid.UUID]string{ev.ID: "event/x/2026-09-24/banner.png"},
			logos:   map[uuid.UUID]string{ev.ID: "event/x/2026-09-24/logo.png"},
		}, objectstore.NoOp{}, failingLinks{})

	detail, err := svc.GetPublishedEventBySlug(ctx, ev.Slug)
	require.NoError(t, err, "a signing failure must not fail the detail read")
	assert.Nil(t, detail.LogoURL)
	require.NotNil(t, detail.BannerURL)
	assert.Equal(t, "https://cdn.example.com/banner.png", *detail.BannerURL, "the banner falls back to its column")

	list, err := svc.ListPublishedEvents(ctx)
	require.NoError(t, err, "a signing failure must not fail the listing")
	require.Len(t, list, 1)
	require.NotNil(t, list[0].BannerURL)
	assert.Equal(t, "https://cdn.example.com/banner.png", *list[0].BannerURL)
}

// The store switched off: nothing is wired, and every surface still renders.
func TestWithNoStoreEveryReadStillWorks(t *testing.T) {
	pool := testsupport.RequirePool(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "degrade-no-store", "PUBLISHED")
	svc := event.NewService(pool, event.NewRepository(pool), order.NewRepository(pool),
		testsupport.DiscardLogger()).WithBrandAssets(nil, nil, nil)

	detail, err := svc.GetPublishedEventBySlug(ctx, ev.Slug)
	require.NoError(t, err)
	assert.Nil(t, detail.LogoURL)
	require.NotNil(t, detail.BannerURL)
	assert.Equal(t, "https://cdn.example.com/banner.png", *detail.BannerURL)

	list, err := svc.ListPublishedEvents(ctx)
	require.NoError(t, err)
	require.Len(t, list, 1)
	require.NotNil(t, list[0].BannerURL)
}
