package event_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// Spec 032 FR-021: the detail page (and the venue guidelines card, which reads the
// same payload) resolves the banner the same way the listing does — the uploaded
// banner's signed link, else the text column, else nothing.
func TestTheDetailBannerResolvesUploadedThenColumnThenNothing(t *testing.T) {
	pool := testsupport.RequirePool(t)
	ctx := context.Background()

	uploaded := testsupport.SeedEvent(t, pool, "detail-uploaded", "PUBLISHED")
	column := testsupport.SeedEvent(t, pool, "detail-column", "PUBLISHED")
	neither := testsupport.SeedEvent(t, pool, "detail-neither", "PUBLISHED")
	_, err := pool.Exec(ctx, `UPDATE events SET banner_url = NULL WHERE id = $1`, neither.ID)
	require.NoError(t, err)

	const bannerKey = "event/d/2026-09-24/banner.png"
	const logoKey = "event/d/2026-09-24/logo.png"
	svc := event.NewService(pool, event.NewRepository(pool), order.NewRepository(pool),
		testsupport.DiscardLogger()).
		WithBrandAssets(&countingBrandAssets{
			banners: map[uuid.UUID]string{uploaded.ID: bannerKey},
			logos:   map[uuid.UUID]string{uploaded.ID: logoKey},
		}, objectstore.NoOp{}, fakeLinks{})

	got, err := svc.GetPublishedEventBySlug(ctx, uploaded.Slug)
	require.NoError(t, err)
	require.NotNil(t, got.BannerURL)
	assert.Equal(t, signedFor(bannerKey), *got.BannerURL)
	require.NotNil(t, got.LogoURL)
	assert.Equal(t, signedFor(logoKey), *got.LogoURL)

	got, err = svc.GetPublishedEventBySlug(ctx, column.Slug)
	require.NoError(t, err)
	require.NotNil(t, got.BannerURL)
	assert.Equal(t, "https://cdn.example.com/banner.png", *got.BannerURL)
	assert.Nil(t, got.LogoURL)

	got, err = svc.GetPublishedEventBySlug(ctx, neither.Slug)
	require.NoError(t, err)
	assert.Nil(t, got.BannerURL, "no upload and no column is nothing, and the page shows its placeholder")
	assert.Nil(t, got.LogoURL)
}

// The detail page is read on every guest view of an event. Its logo and banner
// are two rows of one table for one event: one lookup, not one each.
func TestTheDetailResolvesItsLogoAndBannerInOneLookup(t *testing.T) {
	pool := testsupport.RequirePool(t)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "detail-one-lookup", "PUBLISHED")
	assets := &countingBrandAssets{
		banners: map[uuid.UUID]string{ev.ID: "event/d/2026-09-24/banner.png"},
		logos:   map[uuid.UUID]string{ev.ID: "event/d/2026-09-24/logo.png"},
	}
	svc := event.NewService(pool, event.NewRepository(pool), order.NewRepository(pool),
		testsupport.DiscardLogger()).WithBrandAssets(assets, objectstore.NoOp{}, fakeLinks{})

	got, err := svc.GetPublishedEventBySlug(ctx, ev.Slug)
	require.NoError(t, err)

	require.NotNil(t, got.LogoURL)
	require.NotNil(t, got.BannerURL)
	assert.Equal(t, signedFor("event/d/2026-09-24/banner.png"), *got.BannerURL)
	assert.Equal(t, 1, assets.lookups, "the detail read looked its brand images up one kind at a time")
}
