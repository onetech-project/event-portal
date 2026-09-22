package points_test

import (
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

const testVisitorSecret = "0123456789abcdef0123456789abcdef"

func TestAVisitorTokenNamesItsEmailAtItsEvent(t *testing.T) {
	tokens := points.NewVisitorTokens(testVisitorSecret)
	eventID := uuid.New()

	raw, expiresAt, err := tokens.Mint(eventID, "ada@example.com", time.Now())
	require.NoError(t, err)
	assert.WithinDuration(t, time.Now().Add(points.VisitorTokenTTL), expiresAt, time.Minute)

	email, err := tokens.Verify(raw, eventID)
	require.NoError(t, err)
	assert.Equal(t, "ada@example.com", email)
}

func TestAVisitorTokenForAnotherEventIsRefused(t *testing.T) {
	tokens := points.NewVisitorTokens(testVisitorSecret)

	raw, _, err := tokens.Mint(uuid.New(), "ada@example.com", time.Now())
	require.NoError(t, err)

	_, err = tokens.Verify(raw, uuid.New())
	assert.ErrorIs(t, err, points.ErrVisitorTokenInvalid)
}

func TestAnExpiredVisitorTokenIsRefused(t *testing.T) {
	tokens := points.NewVisitorTokens(testVisitorSecret)
	eventID := uuid.New()

	raw, _, err := tokens.Mint(eventID, "ada@example.com", time.Now().Add(-points.VisitorTokenTTL-time.Hour))
	require.NoError(t, err)

	_, err = tokens.Verify(raw, eventID)
	assert.ErrorIs(t, err, points.ErrVisitorTokenInvalid)
}

func TestATamperedVisitorTokenIsRefused(t *testing.T) {
	tokens := points.NewVisitorTokens(testVisitorSecret)
	eventID := uuid.New()
	raw, _, err := tokens.Mint(eventID, "ada@example.com", time.Now())
	require.NoError(t, err)

	forged, _, err := points.NewVisitorTokens("another-secret-another-secret-xx").Mint(eventID, "ada@example.com", time.Now())
	require.NoError(t, err)
	_, err = tokens.Verify(forged, eventID)
	assert.ErrorIs(t, err, points.ErrVisitorTokenInvalid, "a token signed with another key must not verify")

	parts := strings.Split(raw, ".")
	parts[1] = parts[1][:len(parts[1])-2] + "AA"
	_, err = tokens.Verify(strings.Join(parts, "."), eventID)
	assert.ErrorIs(t, err, points.ErrVisitorTokenInvalid)
}

// The staff bearer token is HS256 too. An audience check is what keeps a token
// minted for another purpose from being accepted here even under one key.
func TestATokenWithoutTheVisitorAudienceIsRefused(t *testing.T) {
	tokens := points.NewVisitorTokens(testVisitorSecret)
	eventID := uuid.New()
	other := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"event": eventID.String(), "email": "ada@example.com",
		"exp": time.Now().Add(time.Hour).Unix(),
	})
	raw, err := other.SignedString([]byte(testVisitorSecret))
	require.NoError(t, err)

	_, err = tokens.Verify(raw, eventID)
	assert.ErrorIs(t, err, points.ErrVisitorTokenInvalid)
}

func TestWithoutASecretTheVisitorSurfaceIsUnavailable(t *testing.T) {
	tokens := points.NewVisitorTokens("")

	assert.False(t, tokens.Enabled())
	_, _, err := tokens.Mint(uuid.New(), "ada@example.com", time.Now())
	assert.ErrorIs(t, err, points.ErrVisitorSurfaceUnavailable)
	_, err = tokens.Verify("anything", uuid.New())
	assert.ErrorIs(t, err, points.ErrVisitorSurfaceUnavailable)

	// Entry ids still work, so the public board still has stable keys.
	eventID := uuid.New()
	assert.Equal(t, tokens.EntryID(eventID, "ada@example.com"), tokens.EntryID(eventID, "ada@example.com"))
}

func TestAnEntryIDIsStableOpaqueAndPerEvent(t *testing.T) {
	tokens := points.NewVisitorTokens(testVisitorSecret)
	eventID := uuid.New()

	id := tokens.EntryID(eventID, "ada@example.com")

	// OPACITY, STATED AS A SHAPE RATHER THAN AS A SUBSTRING SEARCH.
	//
	// This asserted `Len(id, 32)` and `NotContains(id, "ada")` — the local part
	// of the address. But "ada" is three HEX DIGITS, and the id is a hex digest
	// of an event id freshly generated each run, so the digest is fresh too: it
	// contained "ada" by coincidence about once every 140 runs (30 positions ×
	// 16⁻³). Measured 2026-09-22, on a full-suite run:
	// `0b01bada589bf130e9a5a41a13c3394c`.
	//
	// The shape is the stronger claim in any case. A pure-hex id cannot hold an
	// `@`, a `.`, or any letter past `f`, so no address can survive into it at
	// all — which is what "names nobody" has to mean. And it cannot flake,
	// because it is not asking whether three characters happened to line up.
	assert.Regexp(t, `^[0-9a-f]{32}$`, id)

	assert.Equal(t, id, points.NewVisitorTokens(testVisitorSecret).EntryID(eventID, "ada@example.com"),
		"the same secret must give the same id across processes")
	assert.NotEqual(t, id, tokens.EntryID(uuid.New(), "ada@example.com"), "ids are per event")
	assert.NotEqual(t, id, tokens.EntryID(eventID, "bob@example.com"))
}
