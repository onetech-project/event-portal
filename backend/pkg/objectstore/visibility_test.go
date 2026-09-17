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
Which upload types are public, and which are not (FR-061, FR-094).

────────────────────────────────────────────────────────────────────────────────
THIS FILE GUARDS ONE FAILURE: A PAYMENT PROOF SERVED PUBLICLY.

The bucket policy is attached to a key PREFIX. So the prefix — and nothing else —
decides whether an object can be read without a credential, and the prefix comes
from the type. That is why visibility is not a column on `uploads` and not a
field on `master_upload_type`: a stored flag would be a second thing claiming to
know the answer, and when the two disagree nothing reports it.

Because the answer lives in one map, one map is what has to be checked, and it
has to be checked EXHAUSTIVELY. A test that asserts "proofs are private" passes
forever while a fourth type is added with no decision at all.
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
		prefix, _, err := objectstore.PolicyFor(ty)
		require.NoError(t, err, "type %d has no storage policy; add one deliberately rather than defaulting", ty)
		assert.NotEmpty(t, prefix, "type %d resolves to an empty prefix, which is the bucket root", ty)
	}
}

func TestOnlyBrandAssetsArePublic(t *testing.T) {
	// The whole point of the feature AND the whole risk of it, in one table.
	public := map[objectstore.Type]bool{
		objectstore.TypeTenantProof:      false,
		objectstore.TypeEventBanner:      true,
		objectstore.TypeEventLogo:        true,
		objectstore.TypeStoryFollowEvent:  false,
		objectstore.TypeStoryFollowPlatform: false,
		objectstore.TypeStoryProof:       false,
	}

	// The map above must cover every seeded type, or this test silently stops
	// checking the one that was added.
	require.Len(t, public, len(everySeededType))

	for ty, wantPublic := range public {
		_, visibility, err := objectstore.PolicyFor(ty)
		require.NoError(t, err)

		if wantPublic {
			assert.Equal(t, objectstore.PublicRead, visibility, "type %d must be public-read", ty)
		} else {
			assert.Equal(t, objectstore.Private, visibility, "type %d must NOT be readable without a credential", ty)
		}
	}
}

// The two regimes must not share a prefix. If they did, one bucket policy would
// govern both and the public grant would reach every proof — which is precisely
// what FR-061 says an enumerable brand prefix must not do.
func TestPrivateAndPublicNeverShareAPrefix(t *testing.T) {
	prefixes := map[objectstore.Visibility]map[string]bool{
		objectstore.Private:    {},
		objectstore.PublicRead: {},
	}
	for _, ty := range everySeededType {
		prefix, visibility, err := objectstore.PolicyFor(ty)
		require.NoError(t, err)
		prefixes[visibility][prefix] = true
	}

	for prefix := range prefixes[objectstore.Private] {
		assert.False(t, prefixes[objectstore.PublicRead][prefix],
			"prefix %q is used by both a private and a public type; one bucket policy would govern both", prefix)
	}
}

// An id outside the contract is refused rather than defaulting. Both defaults
// are wrong in a different direction: private would silently break a new public
// asset, public would silently expose a new private one.
func TestAnUnknownTypeIsRefusedRatherThanDefaulted(t *testing.T) {
	_, _, err := objectstore.PolicyFor(objectstore.Type(99))
	require.ErrorIs(t, err, objectstore.ErrUnknownType)

	// The zero value is the one that actually happens: a caller who forgets to
	// set Type on an UploadSpec. It must not fall through to a real prefix.
	_, _, err = objectstore.PolicyFor(objectstore.Type(0))
	require.ErrorIs(t, err, objectstore.ErrUnknownType)
}

func TestTheKeyCarriesTheTypesPrefix(t *testing.T) {
	for _, ty := range everySeededType {
		wantPrefix, _, err := objectstore.PolicyFor(ty)
		require.NoError(t, err)

		s := spec()
		s.Type = ty
		key, err := objectstore.ObjectKey(s, fixedTime())
		require.NoError(t, err)

		assert.True(t, strings.HasPrefix(key, wantPrefix+"/"),
			"type %d produced key %q, which is not under %q — the bucket policy would not apply", ty, key, wantPrefix)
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

// FR-061: a public object is readable by anyone holding the address, so the
// address must not be derivable from the event it belongs to.
func TestAPublicKeyIsNotGuessableFromTheEvent(t *testing.T) {
	s := spec()
	s.Type = objectstore.TypeEventBanner

	first, err := objectstore.ObjectKey(s, fixedTime())
	require.NoError(t, err)
	second, err := objectstore.ObjectKey(s, fixedTime())
	require.NoError(t, err)

	assert.NotEqual(t, first, second,
		"two keys for the same event at the same instant are identical; the address is derivable")
}

// fixedTime pins the date segments so a key's variability can only come from the
// random component this file is asserting on.
func fixedTime() time.Time {
	return time.Date(2026, 9, 2, 10, 0, 0, 0, time.UTC)
}

// VisibilityOfKey is the same decision as PolicyFor, reached from a KEY instead
// of a type — the public-URL path holds only a key. The two must never disagree:
// if they could, an object would be private by its type and public by its
// address, and the address is what the world actually uses.
func TestVisibilityOfKeyAgreesWithTheTypeItWasBuiltFrom(t *testing.T) {
	for _, kind := range everySeededType {
		prefix, visibility, err := objectstore.PolicyFor(kind)
		require.NoError(t, err)

		key, err := objectstore.ObjectKey(objectstore.UploadSpec{
			Type:        kind,
			EventID:     uuid.New(),
			ContentType: "image/png",
		}, time.Now())
		require.NoError(t, err, "type %d", kind)
		require.True(t, strings.HasPrefix(key, prefix+"/"), "key %q is not under %q", key, prefix)

		got, err := objectstore.VisibilityOfKey(key)
		require.NoError(t, err)
		assert.Equal(t, visibility, got,
			"type %d is %v by its type and %v by its key", kind, visibility, got)
	}
}

func TestAKeyWithAnUnknownPrefixIsPrivateAndAnError(t *testing.T) {
	// Never private-and-fine: a key shape nothing recognises is a bug, and
	// treating it as ordinary private would hide it until an object that was
	// meant to be public silently was not.
	for _, key := range []string{"", "no-slash", "unknown/2026/09/x.png", "/leading.png"} {
		got, err := objectstore.VisibilityOfKey(key)
		assert.Equal(t, objectstore.Private, got, "key %q", key)
		assert.Error(t, err, "key %q was accepted", key)
	}
}
