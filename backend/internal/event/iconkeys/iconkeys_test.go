package iconkeys_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event/iconkeys"
)

// Both embedded files must be the real generated catalogs, not stubs.
func TestBothCatalogsAreEmbedded(t *testing.T) {
	require.Greater(t, iconkeys.Count(), 2000, "the lucide catalog is ~2,007 keys")
	require.Greater(t, iconkeys.BrandCount(), 20, "the brand catalog is curated but not tiny")
}

// The LEGACY bare form must keep resolving. This is the assertion behind SC-011:
// every icon value stored before spec 024 is bare, and if this fails, shipping
// the two-catalog change blanks every activity and guideline icon already saved.
func TestLegacyBareKeysStillResolveAsLucide(t *testing.T) {
	for _, key := range []string{"music", "link", "anchor", "cup-soda", "gamepad-2"} {
		assert.True(t, iconkeys.Valid(key), "bare %q must still be accepted as lucide", key)
	}
}

func TestQualifiedValuesResolveInTheirOwnCatalog(t *testing.T) {
	assert.True(t, iconkeys.Valid("lucide:link-2"))
	assert.True(t, iconkeys.Valid("brand:whatsapp"))
	assert.True(t, iconkeys.Valid("brand:x-twitter"))
}

// The catalogs do not leak into each other: a brand key is not a lucide key and
// vice versa. Without this, a prefix typo would resolve to the wrong mark.
func TestCatalogsDoNotLeak(t *testing.T) {
	assert.False(t, iconkeys.Valid("lucide:whatsapp"), "whatsapp is a brand mark, not a lucide one")
	assert.False(t, iconkeys.Valid("brand:music"), "music is a lucide key, not a brand one")
	assert.False(t, iconkeys.Valid("whatsapp"), "a bare key means lucide, and lucide has no whatsapp")
}

func TestUnknownCatalogIsRefused(t *testing.T) {
	assert.False(t, iconkeys.Valid("simple:whatsapp"))
	assert.False(t, iconkeys.Valid("Brand:whatsapp"), "the catalog name is case-sensitive")
	assert.False(t, iconkeys.Valid(":link"))
	assert.False(t, iconkeys.Valid("brand:"))
	assert.False(t, iconkeys.Valid("brand:whatsapp:extra"), "a malformed value must not be truncated to a valid one")
}

// The seeded platform icons must ALL validate. If any does not, migration 000018
// has written a value the API would refuse on the next edit of that row.
func TestEverySeededPlatformIconIsValid(t *testing.T) {
	for _, icon := range []string{
		"brand:whatsapp", "brand:instagram", "brand:x-twitter", "brand:youtube",
		"brand:tiktok", "brand:facebook", "brand:linkedin", "brand:github", "lucide:link-2",
	} {
		assert.True(t, iconkeys.Valid(icon), "seeded icon %q must validate", icon)
	}
}

// Content blocks stay LUCIDE-ONLY. Spec 024 widened the platform surface, not
// this one — and the asymmetry is the point: the admin picker offers only lucide
// today, so accepting a brand value here would let a crafted request store an
// icon no authoring surface can reproduce (FR-009's invariant, in the direction
// that actually matters).
func TestContentIconsStayLucideOnly(t *testing.T) {
	assert.True(t, iconkeys.ValidContentIcon("music"), "the legacy bare form is unchanged")
	assert.True(t, iconkeys.ValidContentIcon("lucide:music"))

	assert.False(t, iconkeys.ValidContentIcon("brand:whatsapp"),
		"a brand value must not be storable on a content block while the picker cannot offer one")
	assert.False(t, iconkeys.ValidContentIcon("brand:x-twitter"))

	// And the platform check remains the wider one.
	assert.True(t, iconkeys.Valid("brand:whatsapp"))
}
