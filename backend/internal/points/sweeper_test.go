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
FR-062 / T114: an upload nothing ever claimed is rubbish, and rubbish that is
invisible to every surface (`ref_id IS NULL`) is rubbish nobody will ever notice.
The sweeper is the only thing that reaps it.

The interesting behaviour is NOT "old rows go". It is the three ways this can be
wrong in production:

  1. Sweeping a row a cashier is still working with — the credential's ten
     minutes have lapsed but the form is still open. That turns a valid sale
     into "proof missing" at submit.
  2. Sweeping a CLAIMED row. `ref_id` is set on save; if the cut-off were the
     only condition, every proof older than a day would be deleted out from
     under its sale and the dispute path would 404 forever.
  3. Deleting the object but leaving the row, which is the same 404 by another
     route.
*/

// recordingStore is a real-enough object store: it records what was removed so
// the test can assert the objects followed their rows, and can be made to fail.
type recordingStore struct {
	objectstore.NoOp
	removed []string
	err     error
}

func (r *recordingStore) Enabled() bool { return true }

func (r *recordingStore) Remove(_ context.Context, keys ...string) error {
	if r.err != nil {
		return r.err
	}
	r.removed = append(r.removed, keys...)
	return nil
}

// seedUpload mints an intent row and backdates it. Backdating is arrangement of
// TIME, not of business state — the row itself is created through the real
// repository, so a schema the query cannot satisfy still fails here.
func (f fixture) seedUpload(t *testing.T, key string, age time.Duration) uuid.UUID {
	t.Helper()
	id, err := f.repo.CreateUpload(context.Background(), key,
		objectstore.TypeTenantProof, f.cashier, "image/jpeg")
	require.NoError(t, err)

	_, err = f.pool.Exec(context.Background(),
		`UPDATE uploads SET created_at = now() - $2::interval WHERE id = $1`,
		id, age.String())
	require.NoError(t, err)
	return id
}

func (f fixture) uploadExists(t *testing.T, id uuid.UUID) bool {
	t.Helper()
	var n int
	require.NoError(t, f.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM uploads WHERE id = $1`, id).Scan(&n))
	return n == 1
}

func TestTheSweeperRemovesAnAbandonedUploadAndItsObject(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	orphan := f.seedUpload(t, "proofs/abandoned.jpg", 48*time.Hour)

	removed, err := f.svc.SweepOrphanUploads(context.Background(), 24*time.Hour)
	require.NoError(t, err)

	assert.Equal(t, 1, removed)
	assert.False(t, f.uploadExists(t, orphan), "the row survived the sweep")
	assert.Equal(t, []string{"proofs/abandoned.jpg"}, store.removed,
		"the row went but the object stayed; that is a permanent 404, not a cleanup")
}

func TestTheSweeperLeavesAnUploadYoungerThanTheCutOff(t *testing.T) {
	// The cashier who attached a proof twenty minutes ago and is still typing.
	// The credential has expired; the row is still legitimate.
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	fresh := f.seedUpload(t, "proofs/still-typing.jpg", 20*time.Minute)

	removed, err := f.svc.SweepOrphanUploads(context.Background(), 24*time.Hour)
	require.NoError(t, err)

	assert.Zero(t, removed)
	assert.True(t, f.uploadExists(t, fresh),
		"an unclaimed row was swept while its form was still open")
	assert.Empty(t, store.removed)
}

func TestTheSweeperNeverTouchesAClaimedUpload(t *testing.T) {
	// The one that matters most: claimed rows are old by definition, so a
	// cut-off-only rule deletes every proof in the system after a day.
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	claimed := f.seedUpload(t, "proofs/attached-to-a-sale.jpg", 90*24*time.Hour)
	_, err := f.pool.Exec(context.Background(),
		`UPDATE uploads SET ref_id = $2 WHERE id = $1`, claimed, uuid.New())
	require.NoError(t, err)

	removed, err := f.svc.SweepOrphanUploads(context.Background(), 24*time.Hour)
	require.NoError(t, err)

	assert.Zero(t, removed)
	assert.True(t, f.uploadExists(t, claimed),
		"a claimed proof was swept; its sale's dispute path now 404s")
	assert.Empty(t, store.removed)
}

func TestTheSweeperStillReapsRowsWhenTheStoreIsDown(t *testing.T) {
	// A store outage must not stop the TABLE from being reaped. The leftover
	// objects are unreferenced bytes in a bucket whose listing is disabled.
	f := newFixture(t, &noRanking{})
	store := &recordingStore{err: errors.New("minio is down")}
	f.svc.WithProofs(store)

	orphan := f.seedUpload(t, "proofs/store-down.jpg", 48*time.Hour)

	removed, err := f.svc.SweepOrphanUploads(context.Background(), 24*time.Hour)
	require.NoError(t, err, "a store outage must not fail the sweep")

	assert.Equal(t, 1, removed)
	assert.False(t, f.uploadExists(t, orphan))
}

func TestTheSweeperIsQuietWhenThereIsNothingToDo(t *testing.T) {
	f := newFixture(t, &noRanking{})
	store := &recordingStore{}
	f.svc.WithProofs(store)

	removed, err := f.svc.SweepOrphanUploads(context.Background(), 24*time.Hour)
	require.NoError(t, err)
	assert.Zero(t, removed)
	assert.Empty(t, store.removed, "Remove was called with no keys")
}
