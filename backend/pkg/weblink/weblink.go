// Package weblink is THE check for an address this application accepts,
// renders or stores. It is a shared, non-domain utility and therefore lives
// under pkg/ (Constitution Principle I).
//
// ─────────────────────────────────────────────────────────────────────────────
// ONE RULE, THREE VOCABULARIES (consolidated 2026-09-16).
//
// The same twelve lines lived in three places: an event's social link
// (internal/event), a visitor's story link (internal/points) and the gateway's
// base URL (pkg/config). They agreed by accident rather than by construction,
// and the scheme list is the half that must not drift — `javascript:` and
// `file:` parse perfectly well as URLs and are neither somewhere a reader may
// be sent nor something an operator meant to type.
//
// What legitimately differs is what each caller SAYS about a refusal: an admin
// filling a form, a visitor pasting from a share sheet and an operator reading
// a boot log need three different sentences. So this returns a SENTINEL naming
// which rule failed and leaves the wording where the reader is.
// ─────────────────────────────────────────────────────────────────────────────
package weblink

import (
	"errors"
	"net/url"
	"strings"
)

var (
	// ErrMalformed reports an address the URL parser could not read at all.
	ErrMalformed = errors.New("weblink: not an address")
	// ErrScheme reports a scheme outside http and https — including the ones
	// that parse but must never be followed.
	ErrScheme = errors.New("weblink: scheme is not http or https")
	// ErrNoHost reports an address with no host, which `url.Parse` accepts
	// happily: it reads "not a url" as a relative path.
	ErrNoHost = errors.New("weblink: address has no host")
)

// Parse returns the address when it is one this application accepts, or the
// sentinel saying which rule it failed.
func Parse(raw string) (*url.URL, error) {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return nil, ErrMalformed
	}
	switch strings.ToLower(parsed.Scheme) {
	case "http", "https":
	default:
		return nil, ErrScheme
	}
	if parsed.Hostname() == "" {
		return nil, ErrNoHost
	}
	return parsed, nil
}

// Host is the address's host, lowercased and without a leading `www.`.
//
// Callers compare hosts — "is this really an Instagram address?", "is this the
// same story shared twice?" — and each one trimming its own is how two of them
// come to disagree about whether `WWW.Instagram.com` matches.
func Host(raw string) (string, error) {
	parsed, err := Parse(raw)
	if err != nil {
		return "", err
	}
	return strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www."), nil
}
