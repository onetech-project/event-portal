package points

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
)

// RecordAdmission puts a visitor the gate just admitted on the rankings a board
// can be reading, and wakes the boards (spec 029 FR-008, FR-011; research R26).
//
// ─────────────────────────────────────────────────────────────────────────────
// A MEMBER, NOT A MOVEMENT (Constitution Principle XI, v9.0.0).
//
// Gate admission may not write the ledger or move a balance, and this does
// neither: it adds the visitor to the CACHED rankings on zero. PostgreSQL already
// has everything the ranking needs — the ticket's status and `validated_at` —
// so the ledger path lists them whether or not this ever runs. What this buys is
// that a board serving a cached ranking shows them too, within FR-011's bound,
// instead of after the TTL.
//
// It returns nothing, because the admission has already committed in another
// domain and a person is standing at the gate. A cache fault is reported the way
// a lost projection is — the drift class Principle VII accepts, repaired by the
// next rebuild or reconciliation — and the boards are woken regardless, so a
// ledger-backed read still shows the newcomer.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) RecordAdmission(ctx context.Context, eventID uuid.UUID, email string, admittedAt time.Time) {
	email = CanonicalEmail(email)
	// FR-008 names an EMAIL. A holder with no address — or the placeholder key
	// their points would be credited to — joins the ranking by scoring, as ever.
	if email == "" || IsPlaceholderEmail(email) {
		return
	}

	if err := s.admitToRankings(ctx, eventID, email, admittedAt); err != nil {
		s.projectionFailed()
		s.log.WarnContext(ctx, "admission did not reach the cached ranking; a rebuild will list them",
			"event_id", eventID.String(), "error", err.Error())
	} else {
		// From the admission's own commit, the interval every award path reports.
		s.observeProjection(admittedAt)
	}

	s.announce(eventID, email)
}

// admitToRankings is `project`'s two-key rule for a member rather than a delta:
// the all-time ranking always, and the set duration's too when one is set — the
// board reads that one, and a cleared duration returns to the other.
func (s *Service) admitToRankings(ctx context.Context, eventID uuid.UUID, email string, admittedAt time.Time) error {
	if s.ranking == nil {
		return nil
	}
	settings, err := s.repo.Settings(ctx, eventID)
	if err != nil {
		// The duration is unknown, so only the all-time ranking can be reached
		// safely. The set duration's ranking, if any, lists them on its next
		// rebuild.
		return errors.Join(err, s.ranking.Admit(ctx, eventID, nil, nil, email, admittedAt))
	}

	err = s.ranking.Admit(ctx, eventID, nil, nil, email, admittedAt)
	if settings.LeaderboardFrom == nil && settings.LeaderboardTo == nil {
		return err
	}
	return errors.Join(err, s.ranking.Admit(ctx, eventID,
		settings.LeaderboardFrom, settings.LeaderboardTo, email, admittedAt))
}
