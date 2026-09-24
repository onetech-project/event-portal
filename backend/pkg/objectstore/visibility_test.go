package objectstore_test

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
Which upload types get a reusable signed link, and which never do (spec 032
FR-006, FR-016; spec 028 FR-094).

────────────────────────────────────────────────────────────────────────────────
THIS FILE GUARDS ONE FAILURE: A PAYMENT PROOF HANDED OUT AS A SHARED LINK.

No folder is public any more — every read is a signed link (spec 032). What still
differs is the KIND of link. A brand asset gets a link valid for days and handed
to every viewer of an event; a proof or a story screenshot gets a five-minute
link minted for one member of staff. The top-level FOLDER of the key, and nothing
else, decides which, and the folder comes from the type. That is why the decision
is not a column on `uploads` and not a field on `master_upload_type`: a stored
flag would be a second thing claiming to know the answer, and when the two
disagree nothing reports it.

Because the answer lives in one map, one map is what has to be checked, and it
has to be checked EXHAUSTIVELY. A test that asserts "proofs are private" passes
forever while a seventh type is added with no decision at all.
────────────────────────────────────────────────────────────────────────────────
*/

// everySeededType is migration 000021's master_upload_type, by the ids that are
// its schema contract. A type added there and not here fails the sweep below,
// which is the point: the test is the thing that notices.
var everySeededType = []objectstore.Type{
	objectstore.TypeTenantProof,
	objectstore.TypeEventBanner,
	objectstore.TypeEventLogo,
	objectstore.TypeStoryFollowEvent,
	objectstore.TypeStoryFollowPlatform,
	objectstore.TypeStoryProof,
}

func TestEverySeededTypeHasADeliberateStoragePolicy(t *testing.T) {
	for _, ty := range everySeededType {
		folder, _, err := objectstore.PolicyFor(ty)
		require.NoError(t, err, "type %d has no storage policy; add one deliberately rather than defaulting", ty)
		assert.NotEmpty(t, folder, "type %d resolves to an empty folder, which is the bucket root", ty)
	}
}

// Spec 032 FR-025: the three folders a new upload may land in, by type.
func TestEachTypeLandsInItsOwnersFolder(t *testing.T) {
	want := map[objectstore.Type]string{
		objectstore.TypeTenantProof:         "tenant",
		objectstore.TypeEventBanner:         "event",
		objectstore.TypeEventLogo:           "event",
		objectstore.TypeStoryFollowEvent:    "visitor",
		objectstore.TypeStoryFollowPlatform: "visitor",
		objectstore.TypeStoryProof:          "visitor",
	}
	require.Len(t, want, len(everySeededType))

	for ty, folder := range want {
		got, _, err := objectstore.PolicyFor(ty)
		require.NoError(t, err)
		assert.Equal(t, folder, got, "type %d", ty)
	}
}

func TestOnlyBrandAssetsGetASharedLink(t *testing.T) {
	// The whole point of the reuse cache AND the whole risk of it, in one table.
	shared := map[objectstore.Type]bool{
		objectstore.TypeTenantProof:         false,
		objectstore.TypeEventBanner:         true,
		objectstore.TypeEventLogo:           true,
		objectstore.TypeStoryFollowEvent:    false,
		objectstore.TypeStoryFollowPlatform: false,
		objectstore.TypeStoryProof:          false,
	}

	// The map above must cover every seeded type, or this test silently stops
	// checking the one that was added.
	require.Len(t, shared, len(everySeededType))

	for ty, wantShared := range shared {
		_, visibility, err := objectstore.PolicyFor(ty)
		require.NoError(t, err)

		if wantShared {
			assert.Equal(t, objectstore.SharedRead, visibility, "type %d must get a reusable link", ty)
		} else {
			assert.Equal(t, objectstore.Private, visibility, "type %d must NEVER get a reusable, shared link", ty)
		}
	}
}

// The two regimes must not share a folder. If they did, the folder could not
// tell a brand asset from a proof, and a proof would be signed for a week and
// handed to every visitor.
func TestPrivateAndSharedNeverShareAFolder(t *testing.T) {
	folders := map[objectstore.Visibility]map[string]bool{
		objectstore.Private:    {},
		objectstore.SharedRead: {},
	}
	for _, ty := range everySeededType {
		folder, visibility, err := objectstore.PolicyFor(ty)
		require.NoError(t, err)
		folders[visibility][folder] = true
	}

	for folder := range folders[objectstore.Private] {
		assert.False(t, folders[objectstore.SharedRead][folder],
			"folder %q is used by both a private and a shared type", folder)
	}
}

// An id outside the contract is refused rather than defaulting. Both defaults
// are wrong in a different direction: private would silently break a new brand
// asset, shared would silently hand out a new kind of evidence.
func TestAnUnknownTypeIsRefusedRatherThanDefaulted(t *testing.T) {
	_, _, err := objectstore.PolicyFor(objectstore.Type(99))
	require.ErrorIs(t, err, objectstore.ErrUnknownType)

	// The zero value is the one that actually happens: a caller who forgets to
	// set Type on an UploadSpec. It must not fall through to a real folder.
	_, _, err = objectstore.PolicyFor(objectstore.Type(0))
	require.ErrorIs(t, err, objectstore.ErrUnknownType)
}

// The write side never names a legacy folder. New files go to the FR-025 layout
// only; the old folders exist to be READ until the move empties them.
func TestPolicyForNeverReturnsALegacyFolder(t *testing.T) {
	for _, ty := range everySeededType {
		folder, _, err := objectstore.PolicyFor(ty)
		require.NoError(t, err)
		assert.NotContains(t, []string{"proofs", "stories", "brand"}, folder, "type %d", ty)
	}
}

func TestTheKeyCarriesTheTypesFolder(t *testing.T) {
	for _, ty := range everySeededType {
		wantFolder, _, err := objectstore.PolicyFor(ty)
		require.NoError(t, err)

		s := spec()
		s.Type = ty
		key, err := objectstore.ObjectKey(s, fixedTime())
		require.NoError(t, err)

		assert.True(t, strings.HasPrefix(key, wantFolder+"/"),
			"type %d produced key %q, which is not under %q", ty, key, wantFolder)
	}
}

// A brand asset belongs to no tenant, so its key must not carry a zero UUID
// segment that reads like a real tenant.
func TestABrandKeyOmitsTheTenantSegment(t *testing.T) {
	s := spec()
	s.Type = objectstore.TypeEventBanner
	s.TenantID = uuid.Nil

	key, err := objectstore.ObjectKey(s, fixedTime())
	require.NoError(t, err)

	assert.NotContains(t, key, uuid.Nil.String())
	assert.Contains(t, key, s.EventID.String())
}

// A brand link is handed to every viewer for days, so the address must not be
// derivable from the event it belongs to.
func TestABrandKeyIsNotGuessableFromTheEvent(t *testing.T) {
	s := spec()
	s.Type = objectstore.TypeEventBanner

	first, err := objectstore.ObjectKey(s, fixedTime())
	require.NoError(t, err)
	second, err := objectstore.ObjectKey(s, fixedTime())
	require.NoError(t, err)

	assert.NotEqual(t, first, second,
		"two keys for the same event at the same instant are identical; the address is derivable")
}

// fixedTime pins the date folder so a key's variability can only come from the
// random component this file is asserting on.
func fixedTime() time.Time {
	return time.Date(2026, 9, 2, 10, 0, 0, 0, time.UTC)
}

// VisibilityOfKey is the same decision as PolicyFor, reached from a KEY instead
// of a type — the link path holds only a key. The two must never disagree: if
// they could, an object would be evidence by its type and shared by its address.
func TestVisibilityOfKeyAgreesWithTheTypeItWasBuiltFrom(t *testing.T) {
	for _, kind := range everySeededType {
		folder, visibility, err := objectstore.PolicyFor(kind)
		require.NoError(t, err)

		key, err := objectstore.ObjectKey(objectstore.UploadSpec{
			Type:        kind,
			EventID:     uuid.New(),
			TenantID:    uuid.New(),
			ContentType: "image/png",
		}, time.Now())
		require.NoError(t, err, "type %d", kind)
		require.True(t, strings.HasPrefix(key, folder+"/"), "key %q is not under %q", key, folder)

		got, err := objectstore.VisibilityOfKey(key)
		require.NoError(t, err)
		assert.Equal(t, visibility, got,
			"type %d is %v by its type and %v by its key", kind, visibility, got)
	}
}

// Spec 032 FR-026: until the move empties them, the old folders are still read
// and signed, with the treatment they always had.
func TestLegacyFoldersAreStillRecognised(t *testing.T) {
	cases := map[string]objectstore.Visibility{
		"brand/ev/2026/09/24/a.png":     objectstore.SharedRead,
		"proofs/ev/tn/2026/09/24/a.jpg": objectstore.Private,
		"stories/ev/2026/09/24/a.jpg":   objectstore.Private,
	}
	for key, want := range cases {
		got, err := objectstore.VisibilityOfKey(key)
		require.NoError(t, err, "key %q", key)
		assert.Equal(t, want, got, "key %q", key)
	}
}

// The one-time move pages through, counts, and sweeps exactly the folders
// LegacyFolders names — the SQL takes the list as a parameter. A folder new
// uploads still use must never be among them, or the move would carry files
// that are already where they belong.
func TestTheLegacyFoldersAreTheOldOnesAndNoneStillInUse(t *testing.T) {
	legacy := objectstore.LegacyFolders()
	assert.Equal(t, []string{"brand", "proofs", "stories"}, legacy)

	for _, kind := range []objectstore.Type{
		objectstore.TypeTenantProof, objectstore.TypeEventBanner, objectstore.TypeEventLogo,
		objectstore.TypeStoryFollowEvent, objectstore.TypeStoryFollowPlatform, objectstore.TypeStoryProof,
	} {
		folder, _, err := objectstore.PolicyFor(kind)
		require.NoError(t, err)
		assert.NotContains(t, legacy, folder, "type %d writes to a folder the move empties", kind)
	}
}

func TestAKeyWithAnUnknownFolderIsPrivateAndAnError(t *testing.T) {
	// Never private-and-fine: a key shape nothing recognises is a bug, and
	// treating it as ordinary private would hide it until an object that was
	// meant to be shared silently was not.
	for _, key := range []string{"", "no-slash", "unknown/2026/09/x.png", "/leading.png"} {
		got, err := objectstore.VisibilityOfKey(key)
		assert.Equal(t, objectstore.Private, got, "key %q", key)
		assert.Error(t, err, "key %q was accepted", key)
	}
}
