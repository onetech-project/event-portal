package points_test

import (
	"context"
	"errors"
	"fmt"
	"path"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
The one-time move (spec 032 FR-026; contracts/objectmove-cli.md).

Database-backed, against an IN-MEMORY store: the Go tier runs no object store, so
the store's real copy, metadata and delete behaviour are rehearsed against the
rig's MinIO instead (quickstart §7). Everything this file asserts is about the
ORDER of those operations and what the database says afterwards — which is
where evidence gets lost if it is going to be.
*/

type memObject struct {
	bytes        []byte
	cacheControl string
	modified     time.Time
}

// memStore is an in-memory ObjectMover that logs every operation, with
// injectable failures.
type memStore struct {
	mu        sync.Mutex
	objects   map[string]memObject
	log       *[]string
	copyErr   map[string]error // by source key
	removeErr map[string]error // by key
	listErr   map[string]error // by prefix
	onCopy    func(src, dst string)
}

func newMemStore(log *[]string) *memStore {
	return &memStore{objects: map[string]memObject{}, log: log,
		copyErr: map[string]error{}, removeErr: map[string]error{}, listErr: map[string]error{}}
}

func (s *memStore) put(key, body string, modified time.Time) {
	s.objects[key] = memObject{bytes: []byte(body), modified: modified}
}

func (s *memStore) Exists(_ context.Context, key string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, ok := s.objects[key]
	return ok, nil
}

func (s *memStore) Copy(_ context.Context, src, dst, cacheControl string) error {
	s.mu.Lock()
	if err := s.copyErr[src]; err != nil {
		s.mu.Unlock()
		return err
	}
	obj, ok := s.objects[src]
	if !ok {
		s.mu.Unlock()
		return fmt.Errorf("no such key %s", src)
	}
	copied := memObject{bytes: append([]byte(nil), obj.bytes...), cacheControl: obj.cacheControl, modified: time.Now()}
	if cacheControl != "" {
		copied.cacheControl = cacheControl
	}
	s.objects[dst] = copied
	*s.log = append(*s.log, "copy "+src)
	hook := s.onCopy
	s.mu.Unlock()
	if hook != nil {
		hook(src, dst)
	}
	return nil
}

func (s *memStore) Remove(_ context.Context, keys ...string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, k := range keys {
		if err := s.removeErr[k]; err != nil {
			return err
		}
		delete(s.objects, k)
		*s.log = append(*s.log, "remove "+k)
	}
	return nil
}

func (s *memStore) ListOlderThan(_ context.Context, prefix string, cutoff time.Time) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := s.listErr[prefix]; err != nil {
		return nil, err
	}
	var out []string
	for k, o := range s.objects {
		if strings.HasPrefix(k, prefix) && o.modified.Before(cutoff) {
			out = append(out, k)
		}
	}
	sort.Strings(out)
	return out, nil
}

// moveRig is the fixture plus a store holding every seeded file.
type moveRig struct {
	fixture
	store *memStore
	log   *[]string
	mover *points.Mover
}

func newMoveRig(t *testing.T) moveRig {
	t.Helper()
	f := newFixture(t, &noRanking{})
	f.svc.WithProofs(&recordingStore{})
	var log []string
	return moveRig{fixture: f, store: newMemStore(&log), log: &log,
		mover: points.NewMover(f.repo, testsupport.DiscardLogger())}
}

// old is when a legacy file landed: well past any orphan cutoff.
var old = time.Now().Add(-48 * time.Hour)

func legacyName() string { return uuid.NewString() + ".png" }

// brandRow seeds a CLAIMED legacy brand asset and its file.
func (m moveRig) brandRow(t *testing.T, kind objectstore.Type) (uuid.UUID, string) {
	t.Helper()
	key := fmt.Sprintf("brand/%s/2026/09/24/%s", m.eventID, legacyName())
	id := m.seedBrandUpload(t, kind, key)
	replaceBrandAsset(t, m.svc, kind, m.eventID, id)
	m.store.put(key, "brand-bytes-"+key, old)
	return id, key
}

// tenantProofRow seeds a CLAIMED legacy tenant proof (claimed by a real sale),
// uploaded as long ago as a legacy file is (backdate).
func (m moveRig) tenantProofRow(t *testing.T) (uuid.UUID, string) {
	t.Helper()
	key := fmt.Sprintf("proofs/%s/%s/2026/09/24/%s", m.eventID, m.tenantID, legacyName())
	id, err := m.repo.CreateUpload(context.Background(), key, objectstore.TypeTenantProof, m.cashier, "image/jpeg")
	require.NoError(t, err)
	_, err = m.sale(t, "10000", id)
	require.NoError(t, err)
	m.backdate(t, id)
	m.store.put(key, "proof-bytes-"+key, old)
	return id, key
}

// backdate makes a row as old as its legacy file. A legacy row IS old — it
// predates spec 032 — and the move treats an unverified proof uploaded moments
// ago differently (its store notification may still be coming).
func (m moveRig) backdate(t *testing.T, id uuid.UUID) {
	t.Helper()
	_, err := m.pool.Exec(context.Background(), `UPDATE uploads SET created_at = $2 WHERE id = $1`, id, old)
	require.NoError(t, err)
}

// storyRow seeds a legacy story proof attached to submission (the claim is set
// directly: the submission is the fixture, the move is the subject).
func (m moveRig) storyRow(t *testing.T, kind objectstore.Type, submission uuid.UUID, scanState int) (uuid.UUID, string) {
	t.Helper()
	key := fmt.Sprintf("stories/%s/2026/09/24/%s", m.eventID, legacyName())
	id, err := m.repo.CreateVisitorUpload(context.Background(), key, kind, m.email, "image/jpeg")
	require.NoError(t, err)
	_, err = m.pool.Exec(context.Background(),
		`UPDATE uploads SET ref_id = $2, scan_state = $3 WHERE id = $1`, id, submission, scanState)
	require.NoError(t, err)
	m.backdate(t, id)
	m.store.put(key, "story-bytes-"+key, old)
	return id, key
}

func (m moveRig) keyOf(t *testing.T, id uuid.UUID) string {
	t.Helper()
	var key string
	require.NoError(t, m.pool.QueryRow(context.Background(),
		`SELECT object_key FROM uploads WHERE id = $1`, id).Scan(&key))
	return key
}

func (m moveRig) landed(t *testing.T, id uuid.UUID) bool {
	t.Helper()
	var landed *time.Time
	require.NoError(t, m.pool.QueryRow(context.Background(),
		`SELECT landed_at FROM uploads WHERE id = $1`, id).Scan(&landed))
	return landed != nil
}

// expectedKey is the FR-025 key the move must build: owner from the database,
// the UTC date of created_at, the old file name.
func (m moveRig) expectedKey(t *testing.T, id uuid.UUID, kind objectstore.Type, tenant uuid.UUID, oldKey string) string {
	t.Helper()
	var created time.Time
	require.NoError(t, m.pool.QueryRow(context.Background(),
		`SELECT created_at FROM uploads WHERE id = $1`, id).Scan(&created))
	key, err := objectstore.KeyFor(kind, m.eventID, tenant, created, path.Base(oldKey))
	require.NoError(t, err)
	return key
}

func apply(notify func(context.Context, ...uuid.UUID) error) points.MoveOptions {
	return points.MoveOptions{Apply: true, Batch: 2, Now: time.Now, OnBrandMoved: notify}
}

// recordNotify logs every cache clear into the store's operation log.
func (m moveRig) recordNotify(fail error) func(context.Context, ...uuid.UUID) error {
	return func(_ context.Context, ids ...uuid.UUID) error {
		entry := "notify"
		for _, id := range ids {
			entry += " " + id.String()
		}
		*m.log = append(*m.log, entry)
		return fail
	}
}

// ─── The main run ──────────────────────────────────────────────────────────────

func TestTheMoveCarriesEveryClaimedFileAndLeavesTheRest(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()

	bannerID, bannerOld := m.brandRow(t, objectstore.TypeEventBanner)
	logoID, logoOld := m.brandRow(t, objectstore.TypeEventLogo)
	proofID, proofOld := m.tenantProofRow(t)
	submission := m.storySubmission(t)
	storyID, storyOld := m.storyRow(t, objectstore.TypeStoryProof, submission, 0) // never verified
	rejectedID, _ := m.storyRow(t, objectstore.TypeStoryFollowEvent, submission, 3)
	pendingID, pendingOld := m.storyRow(t, objectstore.TypeStoryFollowPlatform, submission, 1)

	// Unclaimed: no ref_id.
	unclaimedKey := fmt.Sprintf("brand/%s/2026/09/24/%s", m.eventID, legacyName())
	_, err := m.repo.CreateUpload(ctx, unclaimedKey, objectstore.TypeEventBanner, m.cashier, "image/png")
	require.NoError(t, err)
	m.store.put(unclaimedKey, "unclaimed", old)

	// Unresolvable: a tenant proof whose ref_id names no transaction
	// (uploads.ref_id has no foreign key).
	unresolvedKey := fmt.Sprintf("proofs/%s/%s/2026/09/24/%s", m.eventID, m.tenantID, legacyName())
	unresolvedID, err := m.repo.CreateUpload(ctx, unresolvedKey, objectstore.TypeTenantProof, m.cashier, "image/jpeg")
	require.NoError(t, err)
	_, err = m.pool.Exec(ctx, `UPDATE uploads SET ref_id = $2 WHERE id = $1`, unresolvedID, uuid.New())
	require.NoError(t, err)
	m.backdate(t, unresolvedID)
	m.store.put(unresolvedKey, "unresolved", old)

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(m.recordNotify(nil)))
	require.NoError(t, err)

	// Each claimed row: its FR-025 key, built from the DATABASE owner, same file
	// name, identical bytes, original gone, landed_at set.
	moved := []struct {
		id     uuid.UUID
		kind   objectstore.Type
		tenant uuid.UUID
		old    string
		brand  bool
	}{
		{bannerID, objectstore.TypeEventBanner, uuid.Nil, bannerOld, true},
		{logoID, objectstore.TypeEventLogo, uuid.Nil, logoOld, true},
		{proofID, objectstore.TypeTenantProof, m.tenantID, proofOld, false},
		{storyID, objectstore.TypeStoryProof, uuid.Nil, storyOld, false},
	}
	for _, mv := range moved {
		want := m.expectedKey(t, mv.id, mv.kind, mv.tenant, mv.old)
		assert.Equal(t, want, m.keyOf(t, mv.id), "row %s", mv.old)
		assert.True(t, m.landed(t, mv.id), "a moved row must be marked landed (%s)", mv.old)
		obj, ok := m.store.objects[want]
		require.True(t, ok, "no copy at %s", want)
		assert.True(t, strings.HasSuffix(string(obj.bytes), "-bytes-"+mv.old),
			"the copy at %s does not hold the original's bytes", want)
		_, stillThere := m.store.objects[mv.old]
		assert.False(t, stillThere, "the original %s was not removed", mv.old)
		if mv.brand {
			assert.Equal(t, objectstore.BrandCacheControl, obj.cacheControl, "a brand copy must carry its cache header")
		} else {
			assert.Empty(t, obj.cacheControl, "evidence keeps its metadata unchanged")
		}
	}

	assert.Equal(t, 4, report.Moved)
	assert.Equal(t, 1, report.SkippedUnclaimed)
	assert.Equal(t, 1, report.SkippedRejected)
	assert.Equal(t, 1, report.SkippedPending)
	assert.Equal(t, 1, report.SkippedUnresolved)
	assert.Zero(t, report.Failed)
	assert.Zero(t, report.Kept)
	assert.EqualValues(t, 4, report.Remaining, "unclaimed, rejected, pending and unresolved stay behind")

	// The skipped rows are untouched.
	assert.Equal(t, pendingOld, m.keyOf(t, pendingID))
	assert.Equal(t, unresolvedKey, m.keyOf(t, unresolvedID))
	assert.True(t, strings.HasPrefix(m.keyOf(t, rejectedID), "stories/"))
	_, unclaimedThere := m.store.objects[unclaimedKey]
	assert.True(t, unclaimedThere)

	// The unresolved row is named, and no zero UUID reached any key.
	require.Len(t, report.Problems, 1)
	assert.Equal(t, points.ProblemUnresolved, report.Problems[0].Kind)
	for k := range m.store.objects {
		assert.NotContains(t, k, uuid.Nil.String())
	}

	// ORDER: every brand row's cache clear follows its own copy; the brand
	// originals go only after one final clear with no ids; evidence originals go
	// as they move.
	log := *m.log
	finalNotify := indexOf(log, "notify")
	require.GreaterOrEqual(t, finalNotify, 0, "no final cache clear")
	for _, b := range []string{bannerOld, logoOld} {
		assert.Greater(t, indexOf(log, "remove "+b), finalNotify, "brand original %s removed before the final clear", b)
	}
	assert.Contains(t, log, "notify "+m.eventID.String())
	assert.Less(t, indexOf(log, "remove "+proofOld), finalNotify, "evidence originals go per row")

	// A second run finds nothing more to move.
	again, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(m.recordNotify(nil)))
	require.NoError(t, err)
	assert.Zero(t, again.Moved)
	assert.Zero(t, again.Relinked)
}

func indexOf(log []string, entry string) int {
	for i, e := range log {
		if e == entry {
			return i
		}
	}
	return -1
}

// ─── Copy notifications (D2) ───────────────────────────────────────────────────

// A claimed proof that was never verified keeps scan_state 0 when it moves. The
// store notifies about the copy; that notification must NOT enqueue it, or
// verification could reject — and delete — the only copy there is.
func TestALateCopyNotificationNeverEnqueuesAMovedRow(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, _ := m.tenantProofRow(t)

	_, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)

	size := int64(10)
	enqueued, err := m.repo.MarkUploadLanded(ctx, m.keyOf(t, id), time.Now(), &size)
	require.NoError(t, err)
	assert.False(t, enqueued, "the copy's notification enqueued a moved row")

	var scanState int16
	require.NoError(t, m.pool.QueryRow(ctx, `SELECT scan_state FROM uploads WHERE id = $1`, id).Scan(&scanState))
	assert.Zero(t, scanState)
}

// A normal upload still lands: the new guard only refuses rows that already did.
func TestANormalUploadStillLands(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	key := fmt.Sprintf("tenant/%s/%s/2026-09-24/%s", m.eventID, m.tenantID, legacyName())
	_, err := m.repo.CreateUpload(ctx, key, objectstore.TypeTenantProof, m.cashier, "image/jpeg")
	require.NoError(t, err)

	size := int64(10)
	enqueued, err := m.repo.MarkUploadLanded(ctx, key, time.Now(), &size)
	require.NoError(t, err)
	assert.True(t, enqueued)
}

// A claimed proof at scan_state 0 uploaded moments ago is most likely waiting
// for its store notification — a credential the previous release minted during
// the deploy lands under a legacy folder — not one whose notification never
// came. Moving it now would mark it landed, and then neither the original's
// notification nor the copy's would enqueue it: it would never be verified. It
// waits for a later run, as a pending row does.
func TestARecentUnverifiedProofWaitsForItsNotification(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, oldKey := m.storyRow(t, objectstore.TypeStoryProof, m.storySubmission(t), 0)
	_, err := m.pool.Exec(ctx, `UPDATE uploads SET created_at = now() - interval '5 minutes' WHERE id = $1`, id)
	require.NoError(t, err)

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)

	assert.Zero(t, report.Moved, "a proof whose notification may still arrive was moved")
	assert.Equal(t, 1, report.SkippedPending, "it is counted as pending, so the run asks to be repeated")
	assert.Equal(t, oldKey, m.keyOf(t, id))

	size := int64(10)
	enqueued, err := m.repo.MarkUploadLanded(ctx, oldKey, time.Now(), &size)
	require.NoError(t, err)
	assert.True(t, enqueued, "its notification must still put it through verification")
}

// A brand file never gets a store notification at all, so however new it is
// there is nothing to wait for.
func TestARecentBrandFileMovesAtOnce(t *testing.T) {
	m := newMoveRig(t)
	id, oldKey := m.brandRow(t, objectstore.TypeEventLogo)

	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, apply(nil))
	require.NoError(t, err)

	assert.Equal(t, 1, report.Moved)
	assert.NotEqual(t, oldKey, m.keyOf(t, id))
}

func TestAPendingRowMovesOnceItsVerdictIsIn(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, oldKey := m.storyRow(t, objectstore.TypeStoryProof, m.storySubmission(t), 1)

	first, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)
	assert.Equal(t, 1, first.SkippedPending)
	assert.Equal(t, oldKey, m.keyOf(t, id))

	_, err = m.pool.Exec(ctx, `UPDATE uploads SET scan_state = 2 WHERE id = $1`, id)
	require.NoError(t, err)
	second, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)
	assert.Equal(t, 1, second.Moved)
	assert.True(t, strings.HasPrefix(m.keyOf(t, id), "visitor/"))
}

// ─── Dry run ───────────────────────────────────────────────────────────────────

func TestADryRunChangesNothing(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	bannerID, bannerOld := m.brandRow(t, objectstore.TypeEventBanner)
	proofID, proofOld := m.tenantProofRow(t)

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, points.MoveOptions{OnBrandMoved: m.recordNotify(nil)})
	require.NoError(t, err)

	assert.Equal(t, 2, report.Moved, "a dry run counts what WOULD move")
	assert.Equal(t, bannerOld, m.keyOf(t, bannerID))
	assert.Equal(t, proofOld, m.keyOf(t, proofID))
	assert.Empty(t, *m.log, "a dry run copied, removed or cleared something")
	assert.Len(t, m.store.objects, 2)
}

// ─── Failures ──────────────────────────────────────────────────────────────────

func TestACopyFailureLeavesTheRowAndTheOriginal(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, oldKey := m.tenantProofRow(t)
	m.store.copyErr[oldKey] = errors.New("store refused")

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)

	assert.Equal(t, 1, report.Failed)
	assert.Equal(t, oldKey, m.keyOf(t, id))
	_, there := m.store.objects[oldKey]
	assert.True(t, there)
	require.Len(t, report.Problems, 1)
	assert.Equal(t, points.ProblemFailed, report.Problems[0].Kind)
}

func TestADeleteFailureKeepsTheOriginalWithTheRowMoved(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, oldKey := m.tenantProofRow(t)
	m.store.removeErr[oldKey] = errors.New("store refused")

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)

	assert.Equal(t, 1, report.Moved)
	assert.Equal(t, 1, report.Kept)
	assert.True(t, strings.HasPrefix(m.keyOf(t, id), "tenant/"))
	_, there := m.store.objects[oldKey]
	assert.True(t, there, "a KEPT original must still be there")
	require.Len(t, report.Problems, 1)
	assert.Equal(t, points.ProblemKept, report.Problems[0].Kind)
}

// D4: a cache clear that fails keeps the brand original — the API's cached
// listing may still name it.
func TestAFailedCacheClearKeepsTheBrandOriginal(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, oldKey := m.brandRow(t, objectstore.TypeEventLogo)

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(m.recordNotify(errors.New("redis down"))))
	require.NoError(t, err)

	assert.Equal(t, 1, report.Moved)
	assert.Equal(t, 1, report.Kept)
	assert.True(t, strings.HasPrefix(m.keyOf(t, id), "event/"))
	_, there := m.store.objects[oldKey]
	assert.True(t, there, "the brand original was deleted although the cache still names it")
}

// A row that changes between the copy and the rekey is left alone, and the copy
// just made is cleaned up because nothing references it.
func TestARowChangedMidRunIsNeverDeleted(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, oldKey := m.tenantProofRow(t)
	var copied string
	m.store.onCopy = func(_, dst string) {
		copied = dst
		_, err := m.pool.Exec(ctx, `UPDATE uploads SET scan_state = 1 WHERE id = $1`, id)
		require.NoError(t, err)
	}

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)

	assert.Equal(t, 1, report.SkippedChanged)
	assert.Equal(t, oldKey, m.keyOf(t, id))
	_, originalThere := m.store.objects[oldKey]
	assert.True(t, originalThere, "a changed row's original was deleted")
	_, copyThere := m.store.objects[copied]
	assert.False(t, copyThere, "the unreferenced copy was left behind")
}

// MOVE-5: a database restored from a pre-move backup — the original is gone but
// its copy sits at the new key. The row is pointed there; nothing is copied.
func TestAMissingOriginalWithItsCopyInPlaceIsRelinked(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, oldKey := m.tenantProofRow(t)
	newKey := m.expectedKey(t, id, objectstore.TypeTenantProof, m.tenantID, oldKey)
	m.store.objects[newKey] = m.store.objects[oldKey]
	delete(m.store.objects, oldKey)

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)

	assert.Equal(t, 1, report.Relinked)
	assert.Equal(t, newKey, m.keyOf(t, id))
	assert.NotContains(t, strings.Join(*m.log, "\n"), "copy ", "a relink copies nothing")
}

func TestADryRunCountsARelinkWithoutMakingIt(t *testing.T) {
	m := newMoveRig(t)
	id, oldKey := m.tenantProofRow(t)
	m.store.objects[m.expectedKey(t, id, objectstore.TypeTenantProof, m.tenantID, oldKey)] = m.store.objects[oldKey]
	delete(m.store.objects, oldKey)

	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, points.MoveOptions{})
	require.NoError(t, err)

	assert.Equal(t, 1, report.Relinked)
	assert.Equal(t, oldKey, m.keyOf(t, id), "a dry run rekeyed a row")
}

// A relinked brand row still has to leave the cached listing, which names its
// old key; there is no original to keep, so a failed clear only logs.
func TestARelinkedBrandRowClearsItsEvent(t *testing.T) {
	m := newMoveRig(t)
	id, oldKey := m.brandRow(t, objectstore.TypeEventBanner)
	newKey := m.expectedKey(t, id, objectstore.TypeEventBanner, uuid.Nil, oldKey)
	m.store.objects[newKey] = m.store.objects[oldKey]
	delete(m.store.objects, oldKey)

	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, apply(m.recordNotify(errors.New("redis down"))))
	require.NoError(t, err)

	assert.Equal(t, 1, report.Relinked)
	assert.Zero(t, report.Kept)
	assert.Equal(t, newKey, m.keyOf(t, id))
	assert.Contains(t, *m.log, "notify "+m.eventID.String())
}

func TestAMissingOriginalWithNoCopyNeedsAPerson(t *testing.T) {
	m := newMoveRig(t)
	ctx := context.Background()
	id, oldKey := m.tenantProofRow(t)
	delete(m.store.objects, oldKey)

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, apply(nil))
	require.NoError(t, err)

	assert.Equal(t, 1, report.SkippedMissing)
	assert.Equal(t, oldKey, m.keyOf(t, id))
	require.Len(t, report.Problems, 1)
	assert.Equal(t, points.ProblemMissing, report.Problems[0].Kind)
}

// ─── Interrupts ────────────────────────────────────────────────────────────────

// An interrupt stops the run BETWEEN rows. The row in flight finishes — copied,
// rekeyed, its original removed — no further row is started, phase B does not
// begin, and a re-run finishes the rest with nothing lost. A cancelled row
// half-way through would leave an original behind a rekeyed row.
func TestAnInterruptStopsBetweenRowsAndARerunFinishes(t *testing.T) {
	m := newMoveRig(t)
	logoID, logoOld := m.brandRow(t, objectstore.TypeEventLogo)
	proofA, oldA := m.tenantProofRow(t)
	proofB, oldB := m.tenantProofRow(t)
	orphan := m.orphan(t, "proofs/", old)
	rows := map[uuid.UUID]string{logoID: logoOld, proofA: oldA, proofB: oldB}

	ctx, interrupt := context.WithCancel(context.Background())
	defer interrupt()
	m.store.onCopy = func(string, string) { interrupt() } // mid-way through the FIRST row
	opts := apply(m.recordNotify(nil))
	opts.Orphans, opts.OrphanAge = true, time.Hour

	report, err := m.mover.MoveLegacyUploads(ctx, m.store, opts)
	require.NoError(t, err)

	assert.True(t, report.Interrupted)
	assert.Equal(t, 1, report.Moved, "the row in flight must finish")
	assert.Zero(t, report.Failed)
	assert.Zero(t, report.Kept)
	assert.Empty(t, report.OrphanCandidates, "an interrupted run must not start phase B")
	_, orphanThere := m.store.objects[orphan]
	assert.True(t, orphanThere)

	// Every row is wholly on one side: moved with its original gone, or untouched.
	moved := 0
	for id, oldKey := range rows {
		_, originalThere := m.store.objects[oldKey]
		if m.keyOf(t, id) == oldKey {
			assert.True(t, originalThere, "an untouched row lost its original %s", oldKey)
			continue
		}
		moved++
		assert.False(t, originalThere, "a moved row's original %s was left behind", oldKey)
	}
	assert.Equal(t, 1, moved)

	m.store.onCopy = nil
	rest, err := m.mover.MoveLegacyUploads(context.Background(), m.store, apply(m.recordNotify(nil)))
	require.NoError(t, err)

	assert.False(t, rest.Interrupted)
	assert.Equal(t, 2, rest.Moved)
	for id, oldKey := range rows {
		newKey := m.keyOf(t, id)
		assert.NotEqual(t, oldKey, newKey)
		obj, ok := m.store.objects[newKey]
		require.True(t, ok, "no file at %s", newKey)
		assert.True(t, strings.HasSuffix(string(obj.bytes), "-bytes-"+oldKey))
		_, originalThere := m.store.objects[oldKey]
		assert.False(t, originalThere)
	}
}

// ─── Phase B: opt-in (H1) ──────────────────────────────────────────────────────

func (m moveRig) orphan(t *testing.T, folder string, modified time.Time) string {
	t.Helper()
	key := fmt.Sprintf("%s%s/2026/09/24/%s", folder, uuid.NewString(), legacyName())
	m.store.put(key, "orphan", modified)
	return key
}

func TestPhaseBDoesNothingUnlessAskedFor(t *testing.T) {
	m := newMoveRig(t)
	key := m.orphan(t, "brand/", old)

	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, apply(nil))
	require.NoError(t, err)

	assert.Zero(t, report.Orphans)
	assert.Empty(t, report.OrphanCandidates)
	_, there := m.store.objects[key]
	assert.True(t, there, "a file this database does not reference was removed without -orphans")
}

func TestPhaseBOnADryRunOnlyLists(t *testing.T) {
	m := newMoveRig(t)
	key := m.orphan(t, "proofs/", old)

	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, points.MoveOptions{
		Orphans: true, OrphanAge: time.Hour,
	})
	require.NoError(t, err)

	assert.Equal(t, []string{key}, report.OrphanCandidates)
	assert.Equal(t, 1, report.Orphans)
	_, there := m.store.objects[key]
	assert.True(t, there)
}

func TestPhaseBRemovesOldUnreferencedFilesAndClearsTheListingForBrand(t *testing.T) {
	m := newMoveRig(t)
	stale := m.orphan(t, "brand/", old)
	young := m.orphan(t, "stories/", time.Now().Add(-time.Minute))

	opts := apply(m.recordNotify(nil))
	opts.Orphans, opts.OrphanAge = true, time.Hour
	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, opts)
	require.NoError(t, err)

	_, staleThere := m.store.objects[stale]
	assert.False(t, staleThere)
	_, youngThere := m.store.objects[young]
	assert.True(t, youngThere, "a file younger than the cutoff was removed")
	assert.Equal(t, 1, report.Orphans)
	assert.Contains(t, *m.log, "notify", "removing a brand/ file must clear the event lists")
}

// Cross-check judgement 1: an original KEPT this run (its cache clear failed) is
// never taken by the same run's phase B — a cached listing may still name it.
func TestPhaseBNeverTakesAnOriginalKeptInTheSameRun(t *testing.T) {
	m := newMoveRig(t)
	_, oldKey := m.brandRow(t, objectstore.TypeEventLogo)

	opts := apply(m.recordNotify(errors.New("redis down")))
	opts.Orphans, opts.OrphanAge = true, time.Hour
	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, opts)
	require.NoError(t, err)

	assert.Equal(t, 1, report.Kept)
	assert.NotContains(t, report.OrphanCandidates, oldKey)
	_, there := m.store.objects[oldKey]
	assert.True(t, there)
}

// The file of a row the move SKIPS — unclaimed here — is still referenced, so
// phase B must leave it however old it is. Only "no row at all" makes an orphan.
func TestPhaseBNeverTakesAFileARowStillReferences(t *testing.T) {
	m := newMoveRig(t)
	key := fmt.Sprintf("brand/%s/2026/09/24/%s", m.eventID, legacyName())
	_, err := m.repo.CreateUpload(context.Background(), key, objectstore.TypeEventBanner, m.cashier, "image/png")
	require.NoError(t, err)
	m.store.put(key, "unclaimed", old)

	opts := apply(nil)
	opts.Orphans, opts.OrphanAge = true, time.Hour
	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, opts)
	require.NoError(t, err)

	assert.Equal(t, 1, report.SkippedUnclaimed)
	assert.Empty(t, report.OrphanCandidates)
	_, there := m.store.objects[key]
	assert.True(t, there, "phase B removed the file of a row that still references it")
}

func TestPhaseBCountsAFolderItCannotListOrAnOrphanItCannotRemove(t *testing.T) {
	m := newMoveRig(t)
	m.store.listErr["stories/"] = errors.New("list refused")
	stuck := m.orphan(t, "proofs/", old)
	m.store.removeErr[stuck] = errors.New("remove refused")

	opts := apply(nil)
	opts.Orphans, opts.OrphanAge = true, time.Hour
	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, opts)
	require.NoError(t, err)

	assert.Equal(t, 2, report.Failed)
	assert.Zero(t, report.Orphans)
	_, there := m.store.objects[stuck]
	assert.True(t, there)
	kinds := map[string]bool{}
	for _, p := range report.Problems {
		kinds[p.Key] = p.Kind == points.ProblemFailed
	}
	assert.True(t, kinds["stories/"], "the unlistable folder is named")
	assert.True(t, kinds[stuck], "the unremovable orphan is named")
}

func TestPhaseBRefusesAZeroAge(t *testing.T) {
	m := newMoveRig(t)

	_, err := m.mover.MoveLegacyUploads(context.Background(), m.store, points.MoveOptions{Orphans: true})

	assert.ErrorIs(t, err, points.ErrOrphanAgeRequired)
}

// A nil clock and a nil callback are defaults, not panics.
func TestNilOptionsAreSafeDefaults(t *testing.T) {
	m := newMoveRig(t)
	m.brandRow(t, objectstore.TypeEventBanner)

	report, err := m.mover.MoveLegacyUploads(context.Background(), m.store, points.MoveOptions{
		Apply: true, Orphans: true, OrphanAge: time.Hour,
	})

	require.NoError(t, err)
	assert.Equal(t, 1, report.Moved)
}
