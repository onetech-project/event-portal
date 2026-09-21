package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
)

// sessionCredentialBytes is the size of the secret a session is named by.
//
// Thirty-two bytes of uniform randomness. There is no structure in it to parse,
// no id to read out of it and nothing to verify a signature against: the only
// thing anyone can do with a presentation is hash it and see whether a row has
// that hash. That is the whole point — the carrier the browser holds says
// NOTHING about the session it names, so reading the cookie teaches an attacker
// nothing they did not already have.
const sessionCredentialBytes = 32

// NewSessionCredential mints one session credential and returns it beside the
// hash to store.
//
// Both come back together because they must never be produced apart: a caller
// that hashed the credential itself could hash a DIFFERENT one than it handed
// out, and the session would exist with a secret nobody holds.
func NewSessionCredential() (raw string, hash []byte, err error) {
	buf := make([]byte, sessionCredentialBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", nil, fmt.Errorf("mint session credential: %w", err)
	}
	// base64url without padding: it travels in a cookie, so it must survive a
	// URL, a header and a log line unescaped, and the '=' padding is exactly
	// the character that does not. Thirty-two bytes encode to 43 characters.
	raw = base64.RawURLEncoding.EncodeToString(buf)
	return raw, HashSessionCredential(raw), nil
}

// HashSessionCredential reduces a presented credential to what `token_hash`
// stores. Resolving a session is this function plus an index lookup.
//
// A PLAIN SHA-256 RATHER THAN A PASSWORD KDF, and that is reasoned rather than
// lazy. bcrypt and argon2 buy resistance to a dictionary, because a person
// chose the input and people choose from a small set. Nobody chose this input:
// it is 32 bytes from crypto/rand, so the only attack is exhausting a 256-bit
// space and a work factor moves that from impossible to impossible. What a work
// factor WOULD do is charge it on the authentication path, which every single
// authenticated request in the system runs through.
//
// THE HASH IS NOT THERE TO SLOW AN ATTACKER DOWN. It is there so that a leaked
// database backup is a list of useless digests rather than a bag of working
// sessions (FR-012) — the same reason the credential itself is never written.
//
// It hashes the PRESENTATION, not the decoded bytes: what arrives is compared
// exactly as it arrived, so there is no decode step to disagree about. A
// malformed or empty presentation therefore hashes to something ordinary that
// simply matches no row, which is the refusal every other bad credential gets.
func HashSessionCredential(raw string) []byte {
	sum := sha256.Sum256([]byte(raw))
	return sum[:]
}
