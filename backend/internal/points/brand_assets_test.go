package points_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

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

func TestABrandAssetIsAttachedToItsEvent(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	upload := f.seedBrandUpload(t, objectstore.TypeEventBanner, "brand/banner-1.png")
	require.NoError(t, f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventBanner, f.eventID, upload, nil))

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
	require.NoError(t, f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventBanner, f.eventID, first, nil))

	second := f.seedBrandUpload(t, objectstore.TypeEventBanner, "brand/banner-new.png")
	require.NoError(t, f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventBanner, f.eventID, second, nil))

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
	require.NoError(t, f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventBanner, f.eventID, banner, nil))
	require.NoError(t, f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventLogo, f.eventID, logo, nil))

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

	err := f.svc.ReplaceBrandAsset(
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
	require.NoError(t, f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventBanner, f.eventID, live, nil))

	err := f.svc.ReplaceBrandAsset(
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
	require.NoError(t, f.svc.ReplaceBrandAsset(
		context.Background(), objectstore.TypeEventLogo, f.eventID, upload, nil))
	_, err := f.pool.Exec(context.Background(),
		`UPDATE uploads SET created_at = now() - interval '90 days' WHERE id = $1`, upload)
	require.NoError(t, err)

	removed, err := f.svc.SweepOrphanUploads(context.Background(), 24*60*60*1e9)
	require.NoError(t, err)
	assert.Zero(t, removed, "the sweeper deleted an event's live logo")
}
