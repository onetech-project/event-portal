package points_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
Event brand assets (FR-059 to FR-064), the `uploads` half.

Three guarantees, each of which fails in a way the other two would not catch:

  1. Replacement is ATOMIC and ORDERED. The old row must go before the new one
     is claimed, or `uploads_one_live_brand_asset` refuses the claim.
  2. The superseded OBJECT is removed, after the commit.
  3. The type scopes the claim. Ids are opaque UUIDs, so without it a payment
     proof's id could be claimed as a logo — and a logo is served PUBLICLY. That
     is the one failure here with a confidentiality consequence.
*/

func (f fixture) seedBrandUpload(t *testing.T, kind objectstore.Type, key string) uuid.UUID {
	t.Helper()
	id, err := f.repo.CreateUpload(context.Background(), key, kind, f.cashier, "image/png")
	require.NoError(t, err)
	return id
}

// replaceBrandAsset makes uploadID the event's asset of that kind and returns
// the key Replace reported attaching.
func replaceBrandAsset(t *testing.T, svc *points.Service, kind objectstore.Type, eventID, uploadID uuid.UUID) string {
	t.Helper()
	key, err := svc.ReplaceBrandAsset(context.Background(), kind, eventID, uploadID, nil)
	require.NoError(t, err)
	return key
}

func TestABrandAssetIsAttachedToItsEvent(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	upload := f.seedBrandUpload(t, objectstore.TypeEventBanner, "brand/banner-1.png")
	key := replaceBrandAsset(t, f.svc, objectstore.TypeEventBanner, f.eventID, upload)

	// The save finishes (its cache header, the link it answers with) on THIS key,
	// so it must be the file just attached, with no second read to find it.
	assert.Equal(t, "brand/banner-1.png", key)

	live, ok, err := f.repo.BrandAssetFor(context.Background(), objectstore.TypeEventBanner, f.eventID)
	require.NoError(t, err)
	require.True(t, ok)
	assert.Equal(t, upload, live.ID)
	assert.Empty(t, store.removed, "nothing was superseded, so nothing should have been deleted")
}

func TestReplacingABrandAssetLeavesExactlyOneLiveRow(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	first := f.seedBrandUpload(t, objectstore.TypeEventBanner, "brand/banner-old.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventBanner, f.eventID, first)

	second := f.seedBrandUpload(t, objectstore.TypeEventBanner, "brand/banner-new.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventBanner, f.eventID, second)

	live, ok, err := f.repo.BrandAssetFor(context.Background(), objectstore.TypeEventBanner, f.eventID)
	require.NoError(t, err)
	require.True(t, ok)
	assert.Equal(t, second, live.ID, "the event is still showing its old banner")

	var n int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM uploads WHERE type_id = $1 AND ref_id = $2`,
		int16(objectstore.TypeEventBanner), f.eventID).Scan(&n))
	assert.Equal(t, 1, n, "two live banner rows; the partial unique index is not doing its job")

	assert.Equal(t, []string{"brand/banner-old.png"}, store.removed,
		"the superseded OBJECT was left behind, with no row left to find it by")
}

func TestTheBannerAndTheLogoAreIndependent(t *testing.T) {
	// They share a prefix and a table. Superseding by (type, event) rather than
	// by event alone is what keeps setting a logo from deleting the banner.
	f := newFixture(t, &noRanking{})
	f.svc.WithProofs(&recordingStore{})

	banner := f.seedBrandUpload(t, objectstore.TypeEventBanner, "brand/b.png")
	logo := f.seedBrandUpload(t, objectstore.TypeEventLogo, "brand/l.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventBanner, f.eventID, banner)
	replaceBrandAsset(t, f.svc, objectstore.TypeEventLogo, f.eventID, logo)

	stillThere, ok, err := f.repo.BrandAssetFor(context.Background(), objectstore.TypeEventBanner, f.eventID)
	require.NoError(t, err)
	require.True(t, ok, "setting the logo deleted the banner")
	assert.Equal(t, banner, stillThere.ID)
}

func TestAProofCannotBeClaimedAsABrandAsset(t *testing.T) {
	// The one with a confidentiality consequence: brand assets are served from
	// the PUBLIC-READ prefix, so a proof claimed as a logo is a payment document
	// with a public address.
	f := newFixture(t, &noRanking{})
	f.svc.WithProofs(&recordingStore{})

	proof := f.seedBrandUpload(t, objectstore.TypeTenantProof, "proofs/receipt.jpg")

	_, err := f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventLogo, f.eventID, proof, nil)
	require.Error(t, err, "a payment proof was accepted as this event's logo")

	_, ok, err := f.repo.BrandAssetFor(context.Background(), objectstore.TypeEventLogo, f.eventID)
	require.NoError(t, err)
	assert.False(t, ok)
}

func TestAnUnknownUploadIsRefusedWithoutTouchingWhatIsLive(t *testing.T) {
	// The rollback case. The supersede runs FIRST, so if a failed claim did not
	// roll it back, a typo'd id would leave the event with no banner at all.
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	live := f.seedBrandUpload(t, objectstore.TypeEventBanner, "brand/keep-me.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventBanner, f.eventID, live)

	_, err := f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventBanner, f.eventID, uuid.New(), nil)
	require.Error(t, err)

	still, ok, err := f.repo.BrandAssetFor(context.Background(), objectstore.TypeEventBanner, f.eventID)
	require.NoError(t, err)
	require.True(t, ok, "a failed replacement deleted the banner it was meant to replace")
	assert.Equal(t, live.String(), still.ID.String())
	assert.Empty(t, store.removed, "an object was deleted for a transaction that rolled back")
}

func TestABrandAssetIsNoLongerAnOrphan(t *testing.T) {
	// Claimed rows must survive the sweeper, exactly as a sale's proofs do.
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	upload := f.seedBrandUpload(t, objectstore.TypeEventLogo, "brand/logo.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventLogo, f.eventID, upload)
	_, err := f.pool.Exec(context.Background(),
		`UPDATE uploads SET created_at = now() - interval '90 days' WHERE id = $1`, upload)
	require.NoError(t, err)

	removed, err := f.svc.SweepOrphanUploads(context.Background(), 24*60*60*1e9)
	require.NoError(t, err)
	assert.Zero(t, removed, "the sweeper deleted an event's live logo")
}

// Spec 032 FR-021a: the guest listing resolves every card's uploaded banner in
// ONE read, keyed by event. It returns exactly the events that have a claimed
// asset of that kind, and nothing of another kind or another event.
func TestBrandAssetsForResolvesAPageOfEventsInOneRead(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.svc.WithProofs(&recordingStore{})
	ctx := context.Background()

	other := testsupport.SeedEvent(t, f.pool, "banner-other-"+uuid.NewString()[:8], "PUBLISHED")
	unbranded := testsupport.SeedEvent(t, f.pool, "banner-none-"+uuid.NewString()[:8], "PUBLISHED")

	banner := f.seedBrandUpload(t, objectstore.TypeEventBanner, "event/a/2026-09-24/banner.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventBanner, f.eventID, banner)
	// A LOGO on the same event: the wrong kind, so it must not answer for a banner.
	logo := f.seedBrandUpload(t, objectstore.TypeEventLogo, "event/a/2026-09-24/logo.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventLogo, f.eventID, logo)
	otherBanner := f.seedBrandUpload(t, objectstore.TypeEventBanner, "event/b/2026-09-24/banner.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventBanner, other.ID, otherBanner)
	// An unclaimed banner names no event, so it can never be anyone's.
	f.seedBrandUpload(t, objectstore.TypeEventBanner, "event/c/2026-09-24/orphan.png")

	got, err := f.repo.BrandAssetsFor(ctx, objectstore.TypeEventBanner,
		[]uuid.UUID{f.eventID, unbranded.ID})
	require.NoError(t, err)
	assert.Equal(t, map[uuid.UUID]string{f.eventID: "event/a/2026-09-24/banner.png"}, got,
		"only the asked-for events, only banners, only claimed ones")

	both, err := f.repo.BrandAssetsFor(ctx, objectstore.TypeEventBanner,
		[]uuid.UUID{f.eventID, other.ID, unbranded.ID})
	require.NoError(t, err)
	assert.Len(t, both, 2)
	assert.Equal(t, "event/b/2026-09-24/banner.png", both[other.ID])
}

// The detail page's logo and banner in ONE read: every kind, one event, and
// nothing of another event or anything unclaimed.
func TestBrandAssetsOfResolvesEveryKindForOneEventInOneRead(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.svc.WithProofs(&recordingStore{})
	ctx := context.Background()

	other := testsupport.SeedEvent(t, f.pool, "brand-of-other-"+uuid.NewString()[:8], "PUBLISHED")
	banner := f.seedBrandUpload(t, objectstore.TypeEventBanner, "event/a/2026-09-24/banner.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventBanner, f.eventID, banner)
	logo := f.seedBrandUpload(t, objectstore.TypeEventLogo, "event/a/2026-09-24/logo.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventLogo, f.eventID, logo)
	otherLogo := f.seedBrandUpload(t, objectstore.TypeEventLogo, "event/b/2026-09-24/logo.png")
	replaceBrandAsset(t, f.svc, objectstore.TypeEventLogo, other.ID, otherLogo)
	f.seedBrandUpload(t, objectstore.TypeEventBanner, "event/c/2026-09-24/orphan.png")

	got, err := f.repo.BrandAssetsOf(ctx, f.eventID)
	require.NoError(t, err)
	assert.Equal(t, map[objectstore.Type]string{
		objectstore.TypeEventBanner: "event/a/2026-09-24/banner.png",
		objectstore.TypeEventLogo:   "event/a/2026-09-24/logo.png",
	}, got)

	onlyLogo, err := f.repo.BrandAssetsOf(ctx, other.ID)
	require.NoError(t, err)
	assert.Equal(t, map[objectstore.Type]string{objectstore.TypeEventLogo: "event/b/2026-09-24/logo.png"}, onlyLogo,
		"a kind the event has none of is absent")
}

func TestBrandAssetsForAnEmptyPageAsksNothing(t *testing.T) {
	f := newFixture(t, &noRanking{})

	got, err := f.repo.BrandAssetsFor(context.Background(), objectstore.TypeEventBanner, nil)

	require.NoError(t, err)
	assert.Empty(t, got)
}
