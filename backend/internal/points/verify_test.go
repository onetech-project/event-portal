package points_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
FR-156 / FR-157: verifying what actually landed.

The hole this closes is easy to state and easy to underestimate. The upload
policy pins `Content-Type` to a value the CLIENT supplied when it asked for a
credential — so the store faithfully enforces a constraint the uploader chose.
A browser tells the truth. A script sending `image/jpeg` and a zip archive
satisfies every check that existed before this, and the object sits in the
bucket labelled as a payment proof.
*/

// prefixStore serves object bytes and records removals, so a test can arrange
// what actually landed and assert what happened to it.
type prefixStore struct {
	objectstore.NoOp
	bytes    map[string][]byte
	removed  []string
	readErr  error
	disabled bool
}

func (p *prefixStore) Enabled() bool { return !p.disabled }

func (p *prefixStore) ReadPrefix(_ context.Context, key string, n int) ([]byte, error) {
	if p.readErr != nil {
		return nil, p.readErr
	}
	b := p.bytes[key]
	if len(b) > n {
		b = b[:n]
	}
	return b, nil
}

func (p *prefixStore) Remove(_ context.Context, keys ...string) error {
	p.removed = append(p.removed, keys...)
	return nil
}

// cachingStore additionally implements objectstore.CacheControlSetter, the
// OPTIONAL interface a brand asset's long cache lifetime is written through
// (spec 031 FR-008b). `prefixStore` deliberately does not, so the two together
// cover both halves of the type assertion in `cacheBrandAsset`.
type cachingStore struct {
	prefixStore
	cached map[string]string
}

func newCachingStore(bytes map[string][]byte) *cachingStore {
	return &cachingStore{
		prefixStore: prefixStore{bytes: bytes},
		cached:      map[string]string{},
	}
}

func (c *cachingStore) SetCacheControl(_ context.Context, key, value string) error {
	c.cached[key] = value
	return nil
}

var (
	realJPEG = []byte{0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46}
	realPNG  = []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}
	realZIP  = []byte{0x50, 0x4B, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00}
)

// scanStateOf reads the verdict straight from the column, because that column
// IS the queue: a row in the wrong state is either scanned forever or never.
func (f fixture) scanStateOf(t *testing.T, id uuid.UUID) (int16, *string) {
	t.Helper()
	var state int16
	var reason *string
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT scan_state, scan_failure FROM uploads WHERE id = $1`, id).
		Scan(&state, &reason))
	return state, reason
}

func (f fixture) landedUpload(t *testing.T, key, declared string) uuid.UUID {
	t.Helper()
	id, err := f.repo.CreateUpload(context.Background(), key,
		objectstore.TypeTenantProof, f.cashier, declared)
	require.NoError(t, err)

	size := int64(2048)
	queued, err := f.repo.MarkUploadLanded(context.Background(), key, time.Now(), &size)
	require.NoError(t, err)
	require.True(t, queued, "the notification did not enqueue the upload")
	return id
}

func TestAnUploadWhoseBytesMatchIsVerified(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{bytes: map[string][]byte{"proofs/real.jpg": realJPEG}}
	f.svc.WithProofs(store)

	id := f.landedUpload(t, "proofs/real.jpg", "image/jpeg")

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)

	assert.Equal(t, 1, settled)
	state, reason := f.scanStateOf(t, id)
	assert.Equal(t, int16(2), state, "a genuine JPEG was not verified")
	assert.Nil(t, reason)
	assert.Empty(t, store.removed, "a verified proof must not be deleted")
}

// THE ATTACK. A zip archive uploaded under a declared `image/jpeg` — which the
// store accepted, because the declaration was the uploader's own.
func TestAnUploadWhoseBytesLieIsRejectedAndDeleted(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{bytes: map[string][]byte{"proofs/liar.jpg": realZIP}}
	f.svc.WithProofs(store)

	id := f.landedUpload(t, "proofs/liar.jpg", "image/jpeg")

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)

	assert.Equal(t, 1, settled)
	state, reason := f.scanStateOf(t, id)
	assert.Equal(t, int16(3), state)
	require.NotNil(t, reason)
	assert.Contains(t, *reason, "declared image/jpeg")
	assert.Equal(t, []string{"proofs/liar.jpg"}, store.removed,
		"a refused object must not stay in the bucket")
}

// The row OUTLIVES the object it describes, and that ordering is deliberate:
// once the object is gone the row is the only remaining evidence that anything
// was uploaded and refused. Deleting it would erase the incident.
func TestARejectedUploadKeepsItsRowAsTheOnlyEvidence(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{bytes: map[string][]byte{"proofs/gone.jpg": realZIP}}
	f.svc.WithProofs(store)

	id := f.landedUpload(t, "proofs/gone.jpg", "image/jpeg")
	_, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)

	assert.True(t, f.uploadExists(t, id))
}

// A real PNG declared as a JPEG. Both are allowed types, so an implementation
// that merely asked "are these bytes SOME allowed image?" would pass it — and
// the store would then be serving a PNG under a Content-Type it pinned to JPEG.
func TestTheRightKindOfImageUnderTheWrongDeclarationIsRefused(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{bytes: map[string][]byte{"proofs/mislabelled.jpg": realPNG}}
	f.svc.WithProofs(store)

	id := f.landedUpload(t, "proofs/mislabelled.jpg", "image/jpeg")
	_, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)

	state, reason := f.scanStateOf(t, id)
	assert.Equal(t, int16(3), state)
	require.NotNil(t, reason)
	assert.Contains(t, *reason, "bytes are image/png")
}

// A store that is briefly unreachable is not evidence about the file. Marking
// it either way would turn a network blip into a verdict — and a rejection
// deletes the object, so the wrong answer here is destructive.
func TestAnUnreadableObjectStaysInTheQueueRatherThanBeingJudged(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{readErr: errors.New("connection refused")}
	f.svc.WithProofs(store)

	id := f.landedUpload(t, "proofs/unreachable.jpg", "image/jpeg")

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err, "one unreadable object must not fail the whole sweep")
	assert.Equal(t, 0, settled)

	state, _ := f.scanStateOf(t, id)
	assert.Equal(t, int16(1), state, "it must still be pending, for the next tick")
	assert.Empty(t, store.removed)
}

// Same reasoning, one step earlier: with no store configured there is nothing
// to read, and rejecting the backlog on the strength of a missing setting would
// destroy evidence over a deployment mistake.
func TestADisabledStoreLeavesTheQueueAloneRatherThanRejectingIt(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{disabled: true}
	f.svc.WithProofs(store)

	id := f.landedUpload(t, "proofs/nostore.jpg", "image/jpeg")

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, settled)

	state, _ := f.scanStateOf(t, id)
	assert.Equal(t, int16(1), state)
}

// One bad object must not strand the batch, and the next tick retries it — the
// same rule the order-expiry sweeper states for a bad order.
func TestOneUnreadableObjectDoesNotStrandTheRestOfTheBatch(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{bytes: map[string][]byte{
		// "broken" is absent from the map, so it reads as empty and is refused
		// rather than erroring — the batch must still settle both.
		"proofs/good.jpg":   realJPEG,
		"proofs/broken.jpg": nil,
	}}
	f.svc.WithProofs(store)

	good := f.landedUpload(t, "proofs/good.jpg", "image/jpeg")
	broken := f.landedUpload(t, "proofs/broken.jpg", "image/jpeg")

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 2, settled)

	goodState, _ := f.scanStateOf(t, good)
	brokenState, _ := f.scanStateOf(t, broken)
	assert.Equal(t, int16(2), goodState)
	assert.Equal(t, int16(3), brokenState)
}

/*
The enqueue half (FR-157).

A store redelivers. MinIO retries any webhook that did not answer 200, and S3
guarantees at-least-once. So the notification handler is called more than once
for the same object as a matter of course, not as an anomaly.
*/

func TestANotificationForAKeyWeNeverMintedChangesNothing(t *testing.T) {
	f := newFixture(t, &noRanking{})

	size := int64(10)
	queued, err := f.svc.RecordUploadLanded(
		context.Background(), "proofs/never-minted.jpg", time.Now(), &size)

	require.NoError(t, err, "an unknown key is ordinary, not an error")
	assert.False(t, queued)
}

// The idempotency that keeps a verified upload from being scanned forever.
func TestARedeliveredNotificationDoesNotRequeueASettledUpload(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{bytes: map[string][]byte{"proofs/twice.jpg": realJPEG}}
	f.svc.WithProofs(store)

	id := f.landedUpload(t, "proofs/twice.jpg", "image/jpeg")
	_, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)

	// The store delivers the same event again.
	size := int64(2048)
	queued, err := f.svc.RecordUploadLanded(
		context.Background(), "proofs/twice.jpg", time.Now(), &size)
	require.NoError(t, err)
	assert.False(t, queued, "a redelivery pushed a verified upload back into the queue")

	state, _ := f.scanStateOf(t, id)
	assert.Equal(t, int16(2), state)
}

// An upload nobody has told us about is NOT in the queue. Without this the
// worker would try to read objects that do not exist for every abandoned till
// session, and each would log an error every minute until the orphan sweeper
// caught up hours later.
func TestAnUploadThatNeverLandedIsNotScanned(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &prefixStore{readErr: errors.New("should never be called")}
	f.svc.WithProofs(store)

	_, err := f.repo.CreateUpload(context.Background(), "proofs/minted-only.jpg",
		objectstore.TypeTenantProof, f.cashier, "image/jpeg")
	require.NoError(t, err)

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)
	assert.Equal(t, 0, settled)
}


/*
	═══════════════════════════════════════════════════════════════════════════
	A VERIFIED BRAND ASSET BECOMES LONG-LIVED IN BROWSERS (spec 031 FR-008b).

	Written HERE, at verification, because the upload credential is a presigned
	POST policy and minio-go's PostPolicy cannot express Cache-Control. This is
	the one place that already knows an object landed AND is what it claimed.

	Note what these can and cannot prove. That the header is requested, on the
	right objects and not the wrong ones, is pinned here. That setting it leaves
	the object's BYTES untouched is a property of MinIO's server-side copy, which
	a fake cannot demonstrate — `admin-event.spec.ts`'s "stored byte for byte
	what was chosen" is the assertion that covers it, against the real store.
	═══════════════════════════════════════════════════════════════════════════
*/

func (f fixture) landedBrandUpload(t *testing.T, key, declared string) uuid.UUID {
	t.Helper()
	id, err := f.repo.CreateUpload(context.Background(), key,
		objectstore.TypeEventLogo, f.cashier, declared)
	require.NoError(t, err)

	size := int64(2048)
	queued, err := f.repo.MarkUploadLanded(context.Background(), key, time.Now(), &size)
	require.NoError(t, err)
	require.True(t, queued, "the notification did not enqueue the upload")
	return id
}

func TestAVerifiedBrandAssetIsMadeCacheable(t *testing.T) {
	f := newFixture(t, &noRanking{})
	key := "brand/" + uuid.NewString() + ".png"
	store := newCachingStore(map[string][]byte{key: realPNG})
	f.svc.WithProofs(store)

	id := f.landedBrandUpload(t, key, "image/png")

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)
	require.Equal(t, 1, settled)

	state, _ := f.scanStateOf(t, id)
	require.Equal(t, int16(2), state)
	assert.Equal(t, objectstore.BrandCacheControl, store.cached[key],
		"a brand asset must be stored with a long cache lifetime")
	assert.Empty(t, store.removed, "a verified asset must not be deleted")
}

// A PAYMENT PROOF MUST NOT BE CACHED. It is presigned per read, so a long-lived
// header on it would be both useless and a small disclosure of how long a
// credential lasts. The rule is derived from the KEY's prefix, which is the only
// place that actually decides public readability.
func TestAVerifiedPaymentProofIsNotMadeCacheable(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := newCachingStore(map[string][]byte{"proofs/real.jpg": realJPEG})
	f.svc.WithProofs(store)

	f.landedUpload(t, "proofs/real.jpg", "image/jpeg")

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)
	require.Equal(t, 1, settled)

	assert.Empty(t, store.cached, "a payment proof must never be given a cache lifetime")
}

// The header is a HINT. A store that cannot set one — which is every store that
// does not implement the optional interface, including NoOp — must still verify
// its uploads normally.
func TestAStoreThatCannotSetCacheControlStillVerifies(t *testing.T) {
	f := newFixture(t, &noRanking{})
	key := "brand/" + uuid.NewString() + ".png"
	store := &prefixStore{bytes: map[string][]byte{key: realPNG}}
	f.svc.WithProofs(store)

	id := f.landedBrandUpload(t, key, "image/png")

	settled, err := f.svc.VerifyLandedUploads(context.Background())
	require.NoError(t, err)

	assert.Equal(t, 1, settled)
	state, _ := f.scanStateOf(t, id)
	assert.Equal(t, int16(2), state, "a missing cache hint must not block verification")
}
