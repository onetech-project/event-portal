package points

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// VisitorTokenTTL is how long a visitor stays recognised on one device before
// they supply their email again (spec 029 A-11).
const VisitorTokenTTL = 30 * 24 * time.Hour

// visitorAudience is the token's `aud`. It is what stops any other token this
// system signs with HS256 from being presented here, even under the same key.
const visitorAudience = "visitor"

var (
	// ErrVisitorSurfaceUnavailable reports that no VISITOR_TOKEN_SECRET is set,
	// so no visitor token can be issued or checked. The public board is
	// unaffected; only identification and visitor writes are.
	ErrVisitorSurfaceUnavailable = errors.New("points: visitor surface is not configured")
	// ErrVisitorTokenInvalid reports a visitor token that did not verify, for
	// any reason: malformed, tampered, expired, for another event, or another
	// audience's.
	ErrVisitorTokenInvalid = errors.New("points: invalid visitor token")
)

// VisitorTokens signs and checks the visitor token (spec 029 research R3).
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS IS AN ASSERTION, NOT A SESSION, AND NOTHING HERE MAY BE CALLED ONE.
//
// A visitor identifies themselves by supplying an email that holds a ticket.
// There is no password and no proof of possession: anyone who knows an
// attendee's address can act as them (Constitution Principle XII). So there is
// nothing to revoke, and a server-side record would buy no guarantee — Principle
// XIII governs STAFF sessions and does not reach this.
//
// What the signature DOES prove is narrower and still worth having: the
// throttled identification endpoint checked this email against a live ticket at
// this event. A forged cookie cannot skip that check or that throttle.
// ─────────────────────────────────────────────────────────────────────────────
type VisitorTokens struct {
	secret []byte
	// entryKey derives the opaque leaderboard entry id. Derived from the secret
	// rather than equal to it, so one key is never used as two things; random
	// per process when no secret is set, so the public board still has stable
	// ids for the life of the process.
	entryKey []byte
}

// NewVisitorTokens builds the signer. An empty secret yields one that refuses to
// mint or verify but still derives entry ids.
func NewVisitorTokens(secret string) *VisitorTokens {
	t := &VisitorTokens{secret: []byte(secret)}
	if secret != "" {
		mac := hmac.New(sha256.New, t.secret)
		mac.Write([]byte("leaderboard-entry-id"))
		t.entryKey = mac.Sum(nil)
	} else {
		t.entryKey = make([]byte, sha256.Size)
		_, _ = rand.Read(t.entryKey)
	}
	return t
}

// Enabled reports whether visitor tokens can be issued at all.
func (t *VisitorTokens) Enabled() bool { return len(t.secret) > 0 }

// Mint issues a token naming one email at one event, expiring VisitorTokenTTL
// after now.
func (t *VisitorTokens) Mint(eventID uuid.UUID, email string, now time.Time) (string, time.Time, error) {
	if !t.Enabled() {
		return "", time.Time{}, ErrVisitorSurfaceUnavailable
	}
	expiresAt := now.Add(VisitorTokenTTL)
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"aud":   visitorAudience,
		"event": eventID.String(),
		"email": email,
		"iat":   now.Unix(),
		"exp":   expiresAt.Unix(),
	})
	signed, err := token.SignedString(t.secret)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("sign visitor token: %w", err)
	}
	return signed, expiresAt, nil
}

// Verify checks a token for one event and returns the email it names.
//
// Only HS256, only this audience, and an expiry is required — the same
// hardenings the staff token carries. A valid token for ANOTHER event is
// refused: the identity is per event (FR-006).
func (t *VisitorTokens) Verify(raw string, eventID uuid.UUID) (string, error) {
	if !t.Enabled() {
		return "", ErrVisitorSurfaceUnavailable
	}
	parsed, err := jwt.Parse(raw, func(token *jwt.Token) (any, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method %q", token.Header["alg"])
		}
		return t.secret, nil
	},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithExpirationRequired(),
		jwt.WithAudience(visitorAudience),
	)
	if err != nil {
		return "", fmt.Errorf("%w: %s", ErrVisitorTokenInvalid, err)
	}
	claims, ok := parsed.Claims.(jwt.MapClaims)
	if !ok {
		return "", fmt.Errorf("%w: unexpected claims type", ErrVisitorTokenInvalid)
	}
	if claimed, _ := claims["event"].(string); claimed != eventID.String() {
		return "", fmt.Errorf("%w: token is for another event", ErrVisitorTokenInvalid)
	}
	email, _ := claims["email"].(string)
	if email == "" {
		return "", fmt.Errorf("%w: no email", ErrVisitorTokenInvalid)
	}
	return email, nil
}

// EntryID is the opaque, stable id a public leaderboard entry carries in place
// of an email (research R7).
//
// Stable per visitor per event, so rank animations and the "YOU" marker have a
// key; not reversible, and not enumerable without the key, so it names nobody.
// The zero byte separates the two inputs so no event/email pair can collide with
// another by concatenation.
func (t *VisitorTokens) EntryID(eventID uuid.UUID, email string) string {
	mac := hmac.New(sha256.New, t.entryKey)
	mac.Write(eventID[:])
	mac.Write([]byte{0})
	mac.Write([]byte(email))
	return hex.EncodeToString(mac.Sum(nil)[:16])
}
