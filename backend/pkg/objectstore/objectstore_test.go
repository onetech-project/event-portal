package objectstore_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// unreachable is a port nothing listens on.
//
// Every store in this file points at it, and that is the point: if any call
// under test dialled the network, these tests would hang or fail with a
// connection error rather than pass. "No network I/O" is asserted by
// construction rather than by counting requests.
const unreachable = "127.0.0.1:1"

func newStore(t *testing.T) *objectstore.MinIO {
	t.Helper()
	s, err := objectstore.New(objectstore.Options{
		Endpoint:  unreachable,
		AccessKey: "test-access",
		SecretKey: "test-secret-value",
		Bucket:    "ticketing",
		Region:    "us-east-1",
		UploadTTL: 10 * time.Minute,
	})
	require.NoError(t, err)
	return s
}

func spec() objectstore.UploadSpec {
	return objectstore.UploadSpec{
		Type:        objectstore.TypeTenantProof,
		EventID:     uuid.New(),
		TenantID:    uuid.New(),
		ContentType: "image/jpeg",
	}
}

// conditions decodes the policy document the browser will present, which is
// where the constraints actually live. Asserting on the returned fields alone
// would prove only that this code built a map.
func conditions(t *testing.T, cred objectstore.UploadCredential) []any {
	t.Helper()
	raw, ok := cred.Fields["policy"]
	require.True(t, ok, "the credential carries no policy document")

	decoded, err := base64.StdEncoding.DecodeString(raw)
	require.NoError(t, err)

	var doc struct {
		Expiration string `json:"expiration"`
		Conditions []any  `json:"conditions"`
	}
	require.NoError(t, json.Unmarshal(decoded, &doc))
	return doc.Conditions
}

func hasCondition(conds []any, want ...any) bool {
	for _, c := range conds {
		row, ok := c.([]any)
		if !ok || len(row) != len(want) {
			continue
		}
		match := true
		for i := range want {
			// JSON numbers decode as float64; compare numerically where both are.
			a, aNum := row[i].(float64)
			b, bNum := toFloat(want[i])
			if aNum && bNum {
				if a != b {
					match = false
					break
				}
				continue
			}
			if row[i] != want[i] {
				match = false
				break
			}
		}
		if match {
			return true
		}
	}
	return false
}

func toFloat(v any) (float64, bool) {
	switch n := v.(type) {
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case float64:
		return n, true
	default:
		return 0, false
	}
}

func TestMintingIssuesNoNetworkCall(t *testing.T) {
	// The structural guarantee. Minting is pure HMAC over a JSON document, so a
	// handler cannot dial the store between BEGIN and COMMIT even by accident —
	// which Principles IV and XI both require. The store here has nowhere to
	// dial; if minting reached out, this could not pass.
	store := newStore(t)

	done := make(chan struct{})
	go func() {
		defer close(done)
		cred, err := store.MintUpload(context.Background(), spec())
		assert.NoError(t, err)
		assert.NotEmpty(t, cred.Key)
	}()

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("minting blocked, which means it tried to reach the store")
	}
}

func TestAnEmptyRegionIsRefusedAtConstruction(t *testing.T) {
	// Left empty, minting still WORKS — it just quietly starts issuing a live
	// GET ?location first. A transaction-safety guarantee would become a
	// latency spike nobody could trace, so this refuses instead of defaulting.
	_, err := objectstore.New(objectstore.Options{
		Endpoint: unreachable, Bucket: "ticketing", Region: "",
	})
	require.Error(t, err)
	assert.Contains(t, err.Error(), "region")
}

func TestThePolicyPinsTheExactKey(t *testing.T) {
	store := newStore(t)
	cred, err := store.MintUpload(context.Background(), spec())
	require.NoError(t, err)

	// eq, not starts-with. A prefix would let the holder choose the rest of the
	// path, and one tenant could then write into another tenant's namespace.
	assert.True(t, hasCondition(conditions(t, cred), "eq", "$key", cred.Key),
		"the policy does not pin the exact key")
}

func TestThePolicyPinsTheContentType(t *testing.T) {
	store := newStore(t)
	cred, err := store.MintUpload(context.Background(), spec())
	require.NoError(t, err)

	assert.True(t, hasCondition(conditions(t, cred), "eq", "$Content-Type", "image/jpeg"),
		"the policy does not pin the content type")
}

func TestThePolicyPinsAFiveMegabyteCeiling(t *testing.T) {
	// content-length-range is the ONLY S3 primitive that expresses a maximum.
	// A presigned PUT accepts an unbounded body; PresignHeader with
	// Content-Length pins an exact size, not a ceiling. This is why the whole
	// upload path is a POST policy.
	store := newStore(t)
	cred, err := store.MintUpload(context.Background(), spec())
	require.NoError(t, err)

	assert.True(t, hasCondition(conditions(t, cred), "content-length-range", 1, objectstore.MaxProofBytes),
		"the policy does not bound the upload to 1..5MB")
	assert.Equal(t, 5*1024*1024, objectstore.MaxProofBytes)
}

func TestTheLowerBoundRefusesAZeroByteUpload(t *testing.T) {
	// Not padding: without it, an empty body satisfies the policy and produces
	// a "proof" that is a zero-byte file.
	store := newStore(t)
	cred, err := store.MintUpload(context.Background(), spec())
	require.NoError(t, err)

	for _, c := range conditions(t, cred) {
		row, ok := c.([]any)
		if ok && len(row) == 3 && row[0] == "content-length-range" {
			low, _ := toFloat(row[1])
			assert.GreaterOrEqual(t, low, 1.0, "a zero-byte upload would satisfy the policy")
			return
		}
	}
	t.Fatal("no content-length-range condition found")
}

func TestAScriptableImageTypeIsRefused(t *testing.T) {
	// image/svg+xml is what a prefix allowlist ("image/*") would have admitted.
	// An SVG served from the store is stored XSS aimed at whichever member of
	// staff opens the proof.
	store := newStore(t)

	s := spec()
	s.ContentType = "image/svg+xml"
	_, err := store.MintUpload(context.Background(), s)

	require.ErrorIs(t, err, objectstore.ErrUnsupportedContentType)
}

func TestTheAllowlistIsExactlyJPEGAndPNG(t *testing.T) {
	// "JPG, JPEG and PNG" is two MIME values, not three.
	assert.Len(t, objectstore.AllowedContentTypes, 2)
	assert.Equal(t, "jpg", objectstore.AllowedContentTypes["image/jpeg"])
	assert.Equal(t, "png", objectstore.AllowedContentTypes["image/png"])
}

func TestTheKeyIsServerChosenAndScopedToTheTenant(t *testing.T) {
	store := newStore(t)
	s := spec()

	first, err := store.MintUpload(context.Background(), s)
	require.NoError(t, err)
	second, err := store.MintUpload(context.Background(), s)
	require.NoError(t, err)

	assert.NotEqual(t, first.Key, second.Key, "two mints produced the same key")
	assert.True(t, strings.HasPrefix(first.Key, "tenant/"+s.EventID.String()+"/"+s.TenantID.String()+"/"),
		"the key is not scoped under its event and tenant: %s", first.Key)
	assert.True(t, strings.HasSuffix(first.Key, ".jpg"))
}

func TestTheCredentialExpires(t *testing.T) {
	store := newStore(t)
	cred, err := store.MintUpload(context.Background(), spec())
	require.NoError(t, err)

	assert.True(t, cred.ExpiresAt.After(time.Now()))
	assert.True(t, cred.ExpiresAt.Before(time.Now().Add(time.Hour)),
		"a credential handed to one browser for one upload should not be long-lived")
}

func TestTheNoOpRefusesToMintRatherThanReturningNothing(t *testing.T) {
	// A sale exists to capture evidence. Recording one with no proof would be
	// worse than refusing it: the refusal names the step that failed, a missing
	// image never would.
	var store objectstore.Proofs = objectstore.NoOp{}

	_, err := store.MintUpload(context.Background(), spec())

	require.ErrorIs(t, err, objectstore.ErrDisabled)
	assert.False(t, store.Enabled())
	assert.NoError(t, store.Remove(context.Background(), "any/key"),
		"removing from a disabled store should be a no-op, so the sweeper can run regardless")
}

// Spec 029, spec 032 FR-025: a visitor's story proof lands under visitor/, scoped
// to its event, with no tenant segment — the visitor belongs to no tenant, and has
// no account id to put in a path.
func TestAStoryProofKeyIsPrivateAndScopedToItsEvent(t *testing.T) {
	eventID := uuid.New()
	for _, ty := range []objectstore.Type{
		objectstore.TypeStoryFollowEvent, objectstore.TypeStoryFollowPlatform, objectstore.TypeStoryProof,
	} {
		key, err := objectstore.ObjectKey(objectstore.UploadSpec{
			Type: ty, EventID: eventID, ContentType: "image/jpeg",
		}, time.Date(2026, 9, 18, 10, 0, 0, 0, time.UTC))
		require.NoError(t, err)

		assert.True(t, strings.HasPrefix(key, "visitor/"+eventID.String()+"/2026-09-18/"),
			"type %d key is not under visitor/<event>/<date>/: %s", ty, key)
		assert.True(t, strings.HasSuffix(key, ".jpg"))
		visibility, err := objectstore.VisibilityOfKey(key)
		require.NoError(t, err)
		assert.Equal(t, objectstore.Private, visibility)
	}
}

// uuidFile is a fresh-UUID file name with an extension: what ObjectKey appends.
var uuidFile = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$`)

// Spec 032 FR-025: the three layouts, each with ONE date folder.
func TestNewKeysUseTheFlatLayout(t *testing.T) {
	eventID, tenantID := uuid.New(), uuid.New()
	at := time.Date(2026, 9, 24, 10, 0, 0, 0, time.UTC)

	cases := []struct {
		name   string
		spec   objectstore.UploadSpec
		prefix string
	}{
		{"tenant proof", objectstore.UploadSpec{Type: objectstore.TypeTenantProof, EventID: eventID, TenantID: tenantID, ContentType: "image/jpeg"},
			"tenant/" + eventID.String() + "/" + tenantID.String() + "/2026-09-24/"},
		{"story proof", objectstore.UploadSpec{Type: objectstore.TypeStoryProof, EventID: eventID, ContentType: "image/png"},
			"visitor/" + eventID.String() + "/2026-09-24/"},
		{"banner", objectstore.UploadSpec{Type: objectstore.TypeEventBanner, EventID: eventID, ContentType: "image/jpeg"},
			"event/" + eventID.String() + "/2026-09-24/"},
		{"logo", objectstore.UploadSpec{Type: objectstore.TypeEventLogo, EventID: eventID, ContentType: "image/png"},
			"event/" + eventID.String() + "/2026-09-24/"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			key, err := objectstore.ObjectKey(tc.spec, at)
			require.NoError(t, err)

			require.True(t, strings.HasPrefix(key, tc.prefix), "key %q is not under %q", key, tc.prefix)
			assert.Regexp(t, uuidFile, strings.TrimPrefix(key, tc.prefix),
				"everything after the date folder must be one fresh file name: %q", key)
		})
	}
}

// Spec 032 Assumptions: the date folder is the UTC date. A server running in
// Jakarta (UTC+7) must not put a file in tomorrow's folder.
func TestTheDateFolderIsTheUTCDate(t *testing.T) {
	jakarta := time.FixedZone("WIB", 7*60*60)
	eventID := uuid.New()
	s := objectstore.UploadSpec{Type: objectstore.TypeEventLogo, EventID: eventID, ContentType: "image/png"}

	late, err := objectstore.ObjectKey(s, time.Date(2026, 9, 24, 23, 30, 0, 0, jakarta))
	require.NoError(t, err)
	assert.Contains(t, late, "/2026-09-24/", "23:30 WIB on the 24th is 16:30 UTC on the 24th")

	early, err := objectstore.ObjectKey(s, time.Date(2026, 9, 25, 1, 0, 0, 0, jakarta))
	require.NoError(t, err)
	assert.Contains(t, early, "/2026-09-24/", "01:00 WIB on the 25th is 18:00 UTC on the 24th")
}

// KeyFor is the ONE builder of FR-025 paths: new uploads and the move both call
// it, so the layout cannot drift between them.
func TestKeyForBuildsTheLayoutWithTheGivenFileName(t *testing.T) {
	eventID, tenantID := uuid.New(), uuid.New()
	at := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	key, err := objectstore.KeyFor(objectstore.TypeTenantProof, eventID, tenantID, at, "abc.jpg")
	require.NoError(t, err)
	assert.Equal(t, "tenant/"+eventID.String()+"/"+tenantID.String()+"/2026-01-02/abc.jpg", key)

	key, err = objectstore.KeyFor(objectstore.TypeEventLogo, eventID, uuid.Nil, at, "abc.png")
	require.NoError(t, err)
	assert.Equal(t, "event/"+eventID.String()+"/2026-01-02/abc.png", key)

	key, err = objectstore.KeyFor(objectstore.TypeStoryFollowEvent, eventID, uuid.Nil, at, "abc.jpg")
	require.NoError(t, err)
	assert.Equal(t, "visitor/"+eventID.String()+"/2026-01-02/abc.jpg", key)
}

// A zero UUID in a path reads like a real owner. KeyFor refuses to write one.
func TestKeyForRefusesAMissingOwner(t *testing.T) {
	at := time.Now()

	_, err := objectstore.KeyFor(objectstore.TypeEventLogo, uuid.Nil, uuid.Nil, at, "a.png")
	assert.Error(t, err, "a nil event id was accepted")

	_, err = objectstore.KeyFor(objectstore.TypeTenantProof, uuid.New(), uuid.Nil, at, "a.jpg")
	assert.Error(t, err, "a tenant proof with a nil tenant id was accepted")

	_, err = objectstore.KeyFor(objectstore.TypeEventLogo, uuid.New(), uuid.Nil, at, "")
	assert.Error(t, err, "an empty file name was accepted")

	_, err = objectstore.KeyFor(objectstore.TypeEventLogo, uuid.New(), uuid.Nil, at, "nested/a.png")
	assert.Error(t, err, "a file name with a slash would add a folder level")
}
