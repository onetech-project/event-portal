package event_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
Uploaded banners on the guest surfaces (spec 032 FR-021, FR-021a, FR-015).

Spec 028 FR-063 always said an uploaded banner wins over the old `banner_url`
text; the guest pages never did it. These pin the three things that make it
safe to do on the HOTTEST read in the product:

 1. the listing resolves every card's banner in ONE lookup, and a cache hit
    makes NONE (FR-021a);
 2. the cached entry carries the banner's KEY, never its signed link — the link
    is made after the cache read, so a list's lifetime never governs a link's
    expiry (FR-015);
 3. an entry cached by the previous release still decodes whole, so a rolling
    deploy cannot serve a listing of blank events (research R5).
*/

// countingBrandAssets is the `uploads` hop, answering from fixed maps and
// counting batch lookups — the count IS the FR-021a assertion.
type countingBrandAssets struct {
	banners map[uuid.UUID]string
	logos   map[uuid.UUID]string
	many    int
	lookups int // single-event reads, of one kind or of all
	err     error
}

func (c *countingBrandAssets) of(kind objectstore.Type) map[uuid.UUID]string {
	if kind == objectstore.TypeEventLogo {
		return c.logos
	}
	return c.banners
}

func (c *countingBrandAssets) Record(context.Context, string, objectstore.Type, uuid.UUID, string) (uuid.UUID, error) {
	return uuid.New(), nil
}

func (c *countingBrandAssets) Replace(context.Context, objectstore.Type, uuid.UUID, uuid.UUID, *int64) (string, error) {
	return "", nil
}

func (c *countingBrandAssets) Current(_ context.Context, kind objectstore.Type, eventID uuid.UUID) (string, bool, error) {
	c.lookups++
	if c.err != nil {
		return "", false, c.err
	}
	key, ok := c.of(kind)[eventID]
	return key, ok, nil
}

func (c *countingBrandAssets) CurrentAll(_ context.Context, eventID uuid.UUID) (map[objectstore.Type]string, error) {
	c.lookups++
	if c.err != nil {
		return nil, c.err
	}
	out := map[objectstore.Type]string{}
	for _, kind := range []objectstore.Type{objectstore.TypeEventBanner, objectstore.TypeEventLogo} {
		if key, ok := c.of(kind)[eventID]; ok {
			out[kind] = key
		}
	}
	return out, nil
}

func (c *countingBrandAssets) CurrentMany(_ context.Context, kind objectstore.Type, eventIDs []uuid.UUID) (map[uuid.UUID]string, error) {
	c.many++
	if c.err != nil {
		return nil, c.err
	}
	out := map[uuid.UUID]string{}
	for _, id := range eventIDs {
		if key, ok := c.of(kind)[id]; ok {
			out[id] = key
		}
	}
	return out, nil
}

func signedFor(key string) string {
	return "https://store.test/ticketing/" + key + "?X-Amz-Signature=fake"
}

func byID(events []event.EventSummary) map[uuid.UUID]event.EventSummary {
	out := make(map[uuid.UUID]event.EventSummary, len(events))
	for _, e := range events {
		out[e.ID] = e
	}
	return out
}

func TestTheListingShowsAnUploadedBannerThroughASignedLink(t *testing.T) {
	pool, svc, _, _ := newEventTestRig(t)
	ctx := context.Background()

	branded := testsupport.SeedEvent(t, pool, "banner-uploaded", "PUBLISHED")
	plain := testsupport.SeedEvent(t, pool, "banner-column", "PUBLISHED")
	const key = "event/x/2026-09-24/banner.png"
	assets := &countingBrandAssets{banners: map[uuid.UUID]string{branded.ID: key}}
	svc.WithBrandAssets(assets, objectstore.NoOp{}, fakeLinks{})

	first, err := svc.ListPublishedEvents(ctx)
	require.NoError(t, err)
	got := byID(first)

	require.NotNil(t, got[branded.ID].BannerURL)
	assert.Equal(t, signedFor(key), *got[branded.ID].BannerURL, "the uploaded banner wins (spec 028 FR-063)")
	require.NotNil(t, got[plain.ID].BannerURL)
	assert.Equal(t, "https://cdn.example.com/banner.png", *got[plain.ID].BannerURL,
		"with nothing uploaded, the text column is the fallback")
	assert.Equal(t, 1, assets.many, "a cold listing resolves every banner in ONE lookup")

	second, err := svc.ListPublishedEvents(ctx)
	require.NoError(t, err)
	assert.Equal(t, first, second)
	assert.Equal(t, 1, assets.many, "a warm listing makes no lookup at all (FR-021a)")
}

// FR-015: the KEY rides in the cache, never the link. A link stored inside the
// list would expire on the list's schedule, not its own.
func TestTheCachedListingHoldsTheBannerKeyNotItsLink(t *testing.T) {
	pool, svc, c, _ := newEventTestRig(t)
	ctx := context.Background()

	branded := testsupport.SeedEvent(t, pool, "banner-cached", "PUBLISHED")
	const key = "event/y/2026-09-24/banner.png"
	svc.WithBrandAssets(&countingBrandAssets{banners: map[uuid.UUID]string{branded.ID: key}},
		objectstore.NoOp{}, fakeLinks{})

	_, err := svc.ListPublishedEvents(ctx)
	require.NoError(t, err)

	raw, ok, err := c.Get(ctx, cache.EventsPublicKey())
	require.NoError(t, err)
	require.True(t, ok)
	assert.Contains(t, string(raw), key, "the cached entry must carry the banner's object key")
	assert.NotContains(t, string(raw), "X-Amz-Signature", "a signed link was stored inside the cached list")
	assert.NotContains(t, string(raw), "store.test")
}

// Research R5: an entry cached by the previous release is a plain EventSummary
// array. It must decode WHOLE — a wrapper type would decode it into zero values
// and serve a listing of blank events, and `Through` treats only a decode ERROR
// as a miss.
func TestTheListingDecodesAnEntryCachedBeforeSpec032(t *testing.T) {
	pool, svc, c, _ := newEventTestRig(t)
	ctx := context.Background()

	testsupport.SeedEvent(t, pool, "cached-by-old-release", "PUBLISHED")
	assets := &countingBrandAssets{}
	svc.WithBrandAssets(assets, objectstore.NoOp{}, fakeLinks{})

	direct, err := event.NewService(pool, event.NewRepository(pool), order.NewRepository(pool),
		testsupport.DiscardLogger()).ListPublishedEvents(ctx)
	require.NoError(t, err)
	require.Len(t, direct, 1)
	old, err := json.Marshal(direct)
	require.NoError(t, err)
	require.NoError(t, c.Set(ctx, cache.EventsPublicKey(), old))

	got, err := svc.ListPublishedEvents(ctx)

	require.NoError(t, err)
	assert.Equal(t, direct, got, "every field of the old entry must survive")
	assert.Zero(t, assets.many, "the old entry is a hit, so no lookup runs")
}

// FR-011: a lookup that fails costs the banners, never the listing.
func TestTheListingSurvivesABannerLookupThatFails(t *testing.T) {
	pool, svc, _, _ := newEventTestRig(t)
	ctx := context.Background()

	testsupport.SeedEvent(t, pool, "lookup-fails", "PUBLISHED")
	svc.WithBrandAssets(&countingBrandAssets{err: errors.New("uploads unreachable")},
		objectstore.NoOp{}, fakeLinks{})

	got, err := svc.ListPublishedEvents(ctx)

	require.NoError(t, err)
	require.Len(t, got, 1)
	require.NotNil(t, got[0].BannerURL)
	assert.Equal(t, "https://cdn.example.com/banner.png", *got[0].BannerURL)
}
