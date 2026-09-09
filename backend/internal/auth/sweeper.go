package auth

import (
	"context"
	"time"
)

// Sweeper deletes sessions past their expiry.
//
// It enforces NOTHING. An expired session already fails to resolve — the lookup
// checks `expires_at` — so nothing about access depends on this running, and a
// sweep that never fires is a table that grows rather than a door left open.
// That distinction is worth stating because it sets the failure mode: this may
// lag, be slow, or be switched off entirely without becoming a security
// problem, which is why it shares the payment sweeper's simple ticker instead
// of anything with retries or alerting.
//
// Revocation is a different mechanism and is not this. Deactivating a user or
// resetting a password DELETES their sessions in the same transaction, so the
// next request is refused immediately rather than at the next tick.
type Sweeper struct {
	svc      *Service
	interval time.Duration
}

// NewSweeper builds the expired-session sweeper.
func NewSweeper(svc *Service, interval time.Duration) *Sweeper {
	return &Sweeper{svc: svc, interval: interval}
}

// Run sweeps until ctx is cancelled. Meant to be started in its own goroutine
// and stopped by cancelling that context during shutdown.
func (s *Sweeper) Run(ctx context.Context) {
	ticker := time.NewTicker(s.interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.sweepOnce(ctx)
		}
	}
}

func (s *Sweeper) sweepOnce(ctx context.Context) {
	removed, err := s.svc.SweepExpiredSessions(ctx)
	if err != nil {
		s.svc.log.ErrorContext(ctx, "session sweep failed", "error", err.Error())
		return
	}
	if removed > 0 {
		s.svc.log.InfoContext(ctx, "session sweep completed", "sessions_removed", removed)
	}
}

// SweepExpiredSessions removes every session past its expiry, returning how many
// went.
func (s *Service) SweepExpiredSessions(ctx context.Context) (int64, error) {
	return s.repo.SweepExpiredSessions(ctx)
}
