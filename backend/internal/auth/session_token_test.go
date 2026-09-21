package auth_test

import (
	"encoding/base64"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
)

// The credential is the ONLY thing standing between a request and a staff
// account, so what is asserted here is not "the function returns a string": it
// is that two sign-ins can never collide, that the stored form is derived from
// the presented one and not the reverse, and that nothing malformed resolves.

func TestTwoCredentialsNeverCollide(t *testing.T) {
	t.Parallel()

	// A thousand is not a proof — 32 random bytes cannot be exhausted by a test
	// — but it does catch the failure that actually happens in practice, which
	// is a seeded or reused source handing out the same value twice.
	const n = 1000
	seenRaw := make(map[string]struct{}, n)
	seenHash := make(map[string]struct{}, n)

	for range n {
		raw, hash, err := auth.NewSessionCredential()
		require.NoError(t, err)

		_, rawSeen := seenRaw[raw]
		require.False(t, rawSeen, "a credential was minted twice")
		seenRaw[raw] = struct{}{}

		_, hashSeen := seenHash[string(hash)]
		require.False(t, hashSeen, "two credentials hashed to the same value")
		seenHash[string(hash)] = struct{}{}
	}
}

func TestTheHashIsStableForOneCredentialAndDiffersAcrossTwo(t *testing.T) {
	t.Parallel()

	first, firstHash, err := auth.NewSessionCredential()
	require.NoError(t, err)
	second, _, err := auth.NewSessionCredential()
	require.NoError(t, err)

	// Stable, because resolving a session is hashing the presentation and
	// looking it up: a hash that varied would sign everybody out at once.
	assert.Equal(t, firstHash, auth.HashSessionCredential(first))
	assert.Equal(t, firstHash, auth.HashSessionCredential(first), "hashing is not idempotent")

	assert.NotEqual(t, firstHash, auth.HashSessionCredential(second))
}

func TestTheMintedPairAgrees(t *testing.T) {
	t.Parallel()

	// The mint returns both halves precisely so they cannot disagree. If this
	// ever fails, sessions exist whose credential nobody holds.
	raw, hash, err := auth.NewSessionCredential()
	require.NoError(t, err)
	assert.Equal(t, auth.HashSessionCredential(raw), hash)
}

func TestACredentialIs43Base64URLCharacters(t *testing.T) {
	t.Parallel()

	raw, _, err := auth.NewSessionCredential()
	require.NoError(t, err)

	// 32 bytes unpadded base64 is 43 characters. The length is asserted because
	// it is what says the entropy is there: a shorter credential would still
	// work, and would still look like a credential.
	assert.Len(t, raw, 43)

	decoded, err := base64.RawURLEncoding.DecodeString(raw)
	require.NoError(t, err, "a credential must survive a URL, a header and a cookie unescaped")
	assert.Len(t, decoded, 32)

	// No padding, for the same reason.
	assert.NotContains(t, raw, "=")
}

func TestTheHashIsNeverThePresentation(t *testing.T) {
	t.Parallel()

	raw, hash, err := auth.NewSessionCredential()
	require.NoError(t, err)

	// The database must not be able to hand back a working credential. A hash
	// that echoed its input would be exactly that, and would pass every other
	// test in this file.
	assert.NotEqual(t, raw, string(hash))
	assert.NotContains(t, string(hash), raw)
	assert.Len(t, hash, 32, "SHA-256 is 32 bytes")
}

func TestAnEmptyOrMalformedPresentationHashesToSomethingThatMatchesNoRow(t *testing.T) {
	t.Parallel()

	// Nothing here refuses early, and that is the design: a bad presentation
	// takes the same path as a good one and simply fails to match. Refusing it
	// sooner would make "malformed" and "unknown" distinguishable by timing,
	// and they are deliberately the same answer.
	for _, presented := range []string{"", " ", "not-a-credential", "../../etc/passwd", "\x00"} {
		hash := auth.HashSessionCredential(presented)
		assert.Len(t, hash, 32, "presented %q", presented)
		assert.NotEqual(t, presented, string(hash))
	}

	// And the empty string is not a special case that collides with a real one.
	raw, real, err := auth.NewSessionCredential()
	require.NoError(t, err)
	require.NotEmpty(t, raw)
	assert.NotEqual(t, real, auth.HashSessionCredential(""))
}
