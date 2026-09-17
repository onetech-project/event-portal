package points_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
The one `uploads` table, and the three guarantees that are the database's.

They are tested against a real database because they ARE database behaviour: a
partial unique index, a NULL-driven sweep, and a claim scoped by type. A mock
would prove the mock was called.
*/

// mint writes an intent row the way the handler does: a type, a key, and a
// deliberately NULL ref_id.
func (f fixture) mint(t *testing.T, ty objectstore.Type) uuid.UUID {
	t.Helper()
	id, err := f.repo.CreateUpload(context.Background(),
		"key/"+uuid.NewString(), ty, f.cashier, "image/jpeg")
	require.NoError(t, err)
	return id
}

func (f fixture) refOf(t *testing.T, uploadID uuid.UUID) *uuid.UUID {
	t.Helper()
	upload, err := f.repo.Upload(context.Background(), uploadID)
	require.NoError(t, err)
	return upload.RefID
}

// claimBrand saves a brand asset against an event, which is what an admin
// committing a banner does.
func (f fixture) claimBrand(t *testing.T, uploadID uuid.UUID, ty objectstore.Type, eventID uuid.UUID) error {
	t.Helper()
	_, err := f.pool.Exec(context.Background(),
		`UPDATE uploads SET ref_id = $1 WHERE id = $2 AND type_id = $3 AND ref_id IS NULL`,
		eventID, uploadID, int16(ty))
	return err
}

func TestOneSaleClaimsSeveralProofs(t *testing.T) {
	// The reason `uploads_one_live_brand_asset` is PARTIAL and type-scoped. A
	// cashier photographing a two-page receipt attaches two proofs to one sale,
	// and a unique index covering TENANT_PROOF would refuse the second.
	f := newFixture(t, &noRanking{})
	first := f.mint(t, objectstore.TypeTenantProof)
	second := f.mint(t, objectstore.TypeTenantProof)

	result, err := f.sale(t, "25000", first, second)

	require.NoError(t, err)
	assert.Equal(t, result.TransactionID, *f.refOf(t, first))
	assert.Equal(t, result.TransactionID, *f.refOf(t, second))
}

func TestASecondLiveBrandAssetIsRefused(t *testing.T) {
	// FR-064 as a constraint rather than a discipline: an event has one banner.
	f := newFixture(t, &noRanking{})
	first := f.mint(t, objectstore.TypeEventBanner)
	second := f.mint(t, objectstore.TypeEventBanner)

	require.NoError(t, f.claimBrand(t, first, objectstore.TypeEventBanner, f.eventID))

	err := f.claimBrand(t, second, objectstore.TypeEventBanner, f.eventID)

	require.Error(t, err, "a second live banner for one event must be refused by the index")
	assert.Contains(t, err.Error(), "uploads_one_live_brand_asset")
}

func TestReplacingABrandAssetSupersedesTheOldOne(t *testing.T) {
	// The other half: the constraint is not an obstacle, it is what forces the
	// old row (and its object) to be removed instead of accumulating.
	f := newFixture(t, &noRanking{})
	first := f.mint(t, objectstore.TypeEventBanner)
	require.NoError(t, f.claimBrand(t, first, objectstore.TypeEventBanner, f.eventID))

	keys, err := f.repo.SupersedeBrandAsset(context.Background(),
		objectstore.TypeEventBanner, f.eventID)
	require.NoError(t, err)
	require.Len(t, keys, 1, "the superseded key must come back so its object can be deleted")

	second := f.mint(t, objectstore.TypeEventBanner)
	assert.NoError(t, f.claimBrand(t, second, objectstore.TypeEventBanner, f.eventID))
}

func TestABannerAndALogoCoexistForOneEvent(t *testing.T) {
	// The index is on (type_id, ref_id), not on ref_id. An event has one of
	// each, not one in total.
	f := newFixture(t, &noRanking{})
	banner := f.mint(t, objectstore.TypeEventBanner)
	logo := f.mint(t, objectstore.TypeEventLogo)

	require.NoError(t, f.claimBrand(t, banner, objectstore.TypeEventBanner, f.eventID))
	assert.NoError(t, f.claimBrand(t, logo, objectstore.TypeEventLogo, f.eventID))
}

func TestASaleCannotClaimABrandAssetsUpload(t *testing.T) {
	// Upload ids are opaque UUIDs. Without the type scope on the claim, a sale
	// handed a banner's id would consume it and nothing would notice — the
	// banner would vanish from the event and reappear as a payment proof.
	f := newFixture(t, &noRanking{})
	banner := f.mint(t, objectstore.TypeEventBanner)

	_, err := f.sale(t, "25000", banner)

	require.Error(t, err, "a sale must not be able to claim an upload of another type")
	assert.Nil(t, f.refOf(t, banner), "the banner's upload must be left untouched")
	assert.Equal(t, 0, f.count(t, "tenant_transactions"), "and the sale must have rolled back")
}

func TestTheSweepIsTypeBlind(t *testing.T) {
	// One rule — `ref_id IS NULL` — for every type. A second per-type rule is
	// exactly how one type ends up never swept.
	f := newFixture(t, &noRanking{})
	proof := f.mint(t, objectstore.TypeTenantProof)
	banner := f.mint(t, objectstore.TypeEventBanner)
	logo := f.mint(t, objectstore.TypeEventLogo)

	// A claimed upload is NOT an orphan and must survive the sweep.
	claimed := f.mint(t, objectstore.TypeEventBanner)
	require.NoError(t, f.claimBrand(t, claimed, objectstore.TypeEventBanner, f.eventID))

	var keys []string
	rows, err := f.pool.Query(context.Background(),
		`DELETE FROM uploads WHERE ref_id IS NULL AND created_at < $1 RETURNING object_key`,
		time.Now().Add(time.Hour))
	require.NoError(t, err)
	for rows.Next() {
		var k string
		require.NoError(t, rows.Scan(&k))
		keys = append(keys, k)
	}
	rows.Close()

	assert.Len(t, keys, 3, "every unclaimed type must be swept, not just proofs")
	for _, id := range []uuid.UUID{proof, banner, logo} {
		_, err := f.repo.Upload(context.Background(), id)
		assert.Error(t, err, "an unclaimed upload should be gone")
	}
	_, err = f.repo.Upload(context.Background(), claimed)
	assert.NoError(t, err, "a claimed upload must survive the sweep")
}

func TestTheOwningEventIsResolvedNotRead(t *testing.T) {
	// FR-093/FR-094 with no event_id column. A brand asset's ref_id IS the
	// event; a proof's is reached through the transaction.
	f := newFixture(t, &noRanking{})

	banner := f.mint(t, objectstore.TypeEventBanner)
	require.NoError(t, f.claimBrand(t, banner, objectstore.TypeEventBanner, f.eventID))
	bannerRow, err := f.repo.Upload(context.Background(), banner)
	require.NoError(t, err)
	owner, err := f.repo.EventOwning(context.Background(), bannerRow)
	require.NoError(t, err)
	assert.Equal(t, f.eventID, owner)

	proof := f.mint(t, objectstore.TypeTenantProof)
	_, err = f.sale(t, "25000", proof)
	require.NoError(t, err)
	proofRow, err := f.repo.Upload(context.Background(), proof)
	require.NoError(t, err)
	owner, err = f.repo.EventOwning(context.Background(), proofRow)
	require.NoError(t, err)
	assert.Equal(t, f.eventID, owner, "a proof's event comes through its transaction")
}

func TestAnUnclaimedUploadHasNoOwningEvent(t *testing.T) {
	// It belongs to nobody yet, so there is no owner to check a reader against.
	// Refusing is the correct answer; inventing one would be an authorization
	// decision nobody made.
	f := newFixture(t, &noRanking{})
	row, err := f.repo.Upload(context.Background(), f.mint(t, objectstore.TypeTenantProof))
	require.NoError(t, err)

	_, err = f.repo.EventOwning(context.Background(), row)

	require.Error(t, err)
}

// Spec 029 research R14: an upload names exactly one uploader — a staff user or
// a visitor's email, never both and never neither.
func TestAVisitorUploadNamesItsEmailAndNoStaffUser(t *testing.T) {
	f := newFixture(t, &noRanking{})

	id, err := f.repo.CreateVisitorUpload(context.Background(),
		"stories/"+uuid.NewString()+".jpg", objectstore.TypeStoryProof, f.email, "image/jpeg")
	require.NoError(t, err)

	var createdBy *uuid.UUID
	var uploadedBy *string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT created_by, uploaded_by_email FROM uploads WHERE id = $1`, id).Scan(&createdBy, &uploadedBy))
	assert.Nil(t, createdBy)
	require.NotNil(t, uploadedBy)
	assert.Equal(t, f.email, *uploadedBy)
}

func TestAnUploadMustNameExactlyOneUploader(t *testing.T) {
	f := newFixture(t, &noRanking{})

	_, neither := f.pool.Exec(context.Background(),
		`INSERT INTO uploads (object_key, type_id, content_type) VALUES ($1, 6, 'image/jpeg')`,
		"stories/"+uuid.NewString()+".jpg")
	requireConstraint(t, neither, "uploads_one_uploader")

	_, both := f.pool.Exec(context.Background(),
		`INSERT INTO uploads (object_key, type_id, content_type, created_by, uploaded_by_email)
		 VALUES ($1, 6, 'image/jpeg', $2, $3)`,
		"stories/"+uuid.NewString()+".jpg", f.cashier, f.email)
	requireConstraint(t, both, "uploads_one_uploader")
}
