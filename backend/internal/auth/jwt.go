package auth

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

// ErrInvalidToken reports a token that did not verify, whatever the reason.
var ErrInvalidToken = errors.New("auth: invalid token")

// TokenIssuer mints and verifies bearer tokens whose payload carries the
// session id and NOTHING else load-bearing.
//
// That emptiness is the design. A token here is a way to PRESENT a session id,
// not a second source of authority: the session is looked up on every request,
// so a token whose session was revoked is refused even though its signature
// verifies and its expiry has not passed (FR-027). Anything else put in the
// payload — a role, a scope, an event — would be a claim that could disagree
// with the database, and reconciling those disagreements is exactly the work
// the sessions table was introduced to delete (research.md decision 4).
//
// It exists for a planned mobile app that wants a bearer token rather than a
// cookie. Browsers use the cookie and never see one of these.
type TokenIssuer struct {
	secret []byte
	ttl    time.Duration
}

// NewTokenIssuer builds an issuer signing with HS256 and the given lifetime.
func NewTokenIssuer(secret string, ttl time.Duration) *TokenIssuer {
	return &TokenIssuer{secret: []byte(secret), ttl: ttl}
}

// Issue mints a token naming a session.
//
// Its expiry is a CEILING, never a grant: it is the earlier of the issuer's TTL
// and the session's own expiry, so a token can end sooner than its session but
// never outlive it. A token that outlived its session would be a credential
// nothing revokes — which is the failure mode this whole design exists to
// remove.
func (t *TokenIssuer) Issue(sessionID uuid.UUID, sessionExpiresAt time.Time) (string, time.Time, error) {
	now := time.Now()
	expiresAt := now.Add(t.ttl)
	if !sessionExpiresAt.IsZero() && sessionExpiresAt.Before(expiresAt) {
		expiresAt = sessionExpiresAt
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"sid": sessionID.String(),
		"iat": now.Unix(),
		"exp": expiresAt.Unix(),
	})

	signed, err := token.SignedString(t.secret)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("sign session token: %w", err)
	}
	return signed, expiresAt, nil
}

// Verify parses a token and returns the session id it names.
//
// Only HS256 is accepted, and an expiry is required. Letting the token's own
// header choose the algorithm is what makes algorithm-confusion forgeries
// possible, and a token with no `exp` is one that never stops being presentable.
// Both hardenings are carried over from internal/admin/jwt.go unchanged.
//
// A verified token still grants nothing. The caller must resolve the session.
func (t *TokenIssuer) Verify(raw string) (uuid.UUID, error) {
	parsed, err := jwt.Parse(raw, func(token *jwt.Token) (any, error) {
		if _, ok := token.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method %q", token.Header["alg"])
		}
		return t.secret, nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}), jwt.WithExpirationRequired())
	if err != nil {
		return uuid.Nil, fmt.Errorf("%w: %s", ErrInvalidToken, err)
	}

	claims, ok := parsed.Claims.(jwt.MapClaims)
	if !ok {
		return uuid.Nil, fmt.Errorf("%w: unexpected claims type", ErrInvalidToken)
	}

	sid, _ := claims["sid"].(string)
	sessionID, err := uuid.Parse(sid)
	if err != nil {
		return uuid.Nil, fmt.Errorf("%w: sid is not a UUID", ErrInvalidToken)
	}
	return sessionID, nil
}
