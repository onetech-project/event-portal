package points

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// EventRef is what the visitor surface needs to know about an event, and no
// more: which event it is, what to call it, what to show at the top of the
// board, and when earning can last end (spec 029).
type EventRef struct {
	ID   uuid.UUID
	Name string
	Slug string
	// LogoURL is the event's public brand logo, or empty when it has none — a
	// board without a logo still renders.
	LogoURL string
	// EndDate is the event's own end, the countdown's fallback when the
	// leaderboard window has no end (research R21).
	EndDate time.Time
}

// EventProvider is how points reads a PUBLISHED event without importing the
// event domain (Principle II). Satisfied by an adapter in cmd/api.
//
// A missing or unpublished event answers ErrNotFound. Points decides what its
// own surface says about that, so the event domain's refusal never leaks into a
// visitor's response.
type EventProvider interface {
	PublishedEvent(ctx context.Context, id uuid.UUID) (EventRef, error)
}

// WithVisitorTokens attaches the visitor token signer built from
// VISITOR_TOKEN_SECRET. Without this call the service has one that refuses to
// mint, which is the "surface unavailable" state rather than an unsigned one.
func (s *Service) WithVisitorTokens(t *VisitorTokens) *Service {
	s.visitorTokens = t
	return s
}

// Platform is Manjo's own identity on the visitor surface (spec 029 FR-080):
// the account the mission asks every visitor to follow and tag, at every event.
//
// Configuration rather than a row, because it does not vary by event and is not
// an organiser's to change. Its defaults live in pkg/config, so a deployment
// that sets neither variable still names an account rather than printing a gap.
type Platform struct {
	Name      string
	Instagram string
}

// WithPlatform attaches those values. Without this call the service reports them
// empty, which the page renders as "our Instagram" — the same degradation as an
// event that has chosen no account, and never a half-written sentence.
func (s *Service) WithPlatform(p Platform) *Service {
	s.platform = p
	return s
}

// WithEvents attaches the published-event lookup the visitor surface keys on.
// A separate call rather than a constructor parameter, matching WithProofs: the
// event service is built independently of this one.
func (s *Service) WithEvents(e EventProvider) *Service {
	s.events = e
	return s
}
