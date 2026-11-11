package notification

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"

	"github.com/stretchr/testify/assert"
)

// manjoMarkSHA256 is the platform mark's fingerprint (spec 033 FR-004, research R3).
//
// THE SAME LITERAL LIVES IN THE FRONTEND, in
// frontend/components/layout/event-mark.test.tsx, and the pair is the only thing
// holding the two copies of the artwork together.
//
// They cannot be one file. The API image is built with `context: ./backend` and the
// frontend's with `context: ./frontend`, so neither build can see the other tree:
// `go:embed` cannot reach above its module and refuses symlinks, and Next serves
// static files only from its own `public/`. A test that compared the two copies
// directly would pass in a full checkout and fail inside either build context.
//
// So each tier pins its own copy to this value. Replacing the artwork means
// changing BOTH literals, which is a diff a reviewer cannot miss — the enforcement
// spec 016 FR-023c's "no second asset to drift" never had. The master is
// assets/brand-source/manjo.png.
const manjoMarkSHA256 = "b324df49b15769869b47ada1fb9946590afdda0e91415826e12f86f6e164b4a6"

func TestEmbeddedPlatformMarkIsTheManjoMaster(t *testing.T) {
	sum := sha256.Sum256(embeddedLogo)

	assert.Equal(t, manjoMarkSHA256, hex.EncodeToString(sum[:]),
		"the embedded platform mark is not the Manjo master — the documents and the web have drifted")
}
