package ticket

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// codeAttempts bounds retries when a freshly drawn code collides with an existing
// one. With ~1.1e15 combinations a single retry is already implausible; the bound
// stops a broken entropy source from spinning forever.
const codeAttempts = 5

// notFoundMessage is deliberately identical for unknown and malformed codes, so
// the public lookup cannot be used to probe the code format.
const notFoundMessage = "No ticket matches that code."

// AttendeeProvider is the contract this domain needs from the order domain,
// declared here by its consumer (ARCHITECTURE.md §3.2). One ticket is issued per
// attendee, and attendees are the order domain's data.
type AttendeeProvider interface {
	AttendeeIDsForOrder(ctx context.Context, orderID uuid.UUID) ([]uuid.UUID, error)
}

// Service implements ticket issuance and the door-side validation flow.
type Service struct {
	pool      db.Beginner
	repo      *Repository
	attendees AttendeeProvider
	log       *logger.Logger
	// clock reads the instant the admission-window check compares against
	// (spec 015). Injectable so the boundary cases — exactly at the start,
	// exactly at the end, one moment before — are testable without sleeping.
	clock func() time.Time
}

// NewService builds the ticket service.
//
// attendees may be nil for callers that only use the read-side flows (validate,
// mark used, public lookup); IssueTicketsForOrder requires it.
func NewService(pool db.Beginner, repo *Repository, attendees AttendeeProvider, log *logger.Logger) *Service {
	return &Service{pool: pool, repo: repo, attendees: attendees, log: log, clock: time.Now}
}

// WithClock replaces the service's clock, following the same option shape the
// other domains use for their injected collaborators.
func (s *Service) WithClock(now func() time.Time) *Service {
	s.clock = now
	return s
}

// now reads the current instant, defaulting to the wall clock if no service
// option set one.
func (s *Service) now() time.Time {
	if s.clock == nil {
		return time.Now()
	}
	return s.clock()
}

// IssueTicketsForOrder generates the tickets for a freshly paid order: exactly one
// per attendee (constitution, Critical Data Flow Rules). It is the entry point the
// payment webhook's post-payment goroutine calls.
func (s *Service) IssueTicketsForOrder(ctx context.Context, orderID uuid.UUID) error {
	if s.attendees == nil {
		return errors.New("ticket: no attendee provider configured")
	}

	attendeeIDs, err := s.attendees.AttendeeIDsForOrder(ctx, orderID)
	if err != nil {
		return err
	}

	_, err = s.GenerateForOrder(ctx, orderID, attendeeIDs)
	return err
}

// GenerateForOrder issues exactly one ticket per attendee, in a single
// transaction.
//
// It is idempotent: payment providers retry notifications, so an order that
// already has tickets keeps them rather than gaining a second set. Only the unique
// ticket_code is persisted — no QR image or URL is stored anywhere (spec FR-022).
func (s *Service) GenerateForOrder(ctx context.Context, orderID uuid.UUID, attendeeIDs []uuid.UUID) ([]Record, error) {
	existing, err := s.repo.ListByOrderID(ctx, orderID)
	if err != nil {
		return nil, err
	}
	if len(existing) > 0 {
		s.log.InfoContext(ctx, "tickets already issued for order; skipping generation",
			"order_id", orderID.String(), "ticket_count", len(existing))
		return existing, nil
	}
	if len(attendeeIDs) == 0 {
		return []Record{}, nil
	}

	err = db.InTx(ctx, s.pool, func(ctx context.Context, tx pgx.Tx) error {
		for _, attendeeID := range attendeeIDs {
			if err := s.createOneTicket(ctx, tx, orderID, attendeeID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		// A concurrent generation may have won the race; if tickets now exist, that
		// is the correct final state and this call simply has nothing to add.
		if issued, listErr := s.repo.ListByOrderID(ctx, orderID); listErr == nil && len(issued) > 0 {
			return issued, nil
		}
		return nil, err
	}

	issued, err := s.repo.ListByOrderID(ctx, orderID)
	if err != nil {
		return nil, err
	}
	s.log.InfoContext(ctx, "tickets issued", "order_id", orderID.String(), "ticket_count", len(issued))
	return issued, nil
}

func (s *Service) createOneTicket(ctx context.Context, tx pgx.Tx, orderID, attendeeID uuid.UUID) error {
	for range codeAttempts {
		code, err := GenerateCode()
		if err != nil {
			return err
		}

		err = s.repo.CreateTicket(ctx, tx, code, orderID, attendeeID)
		if err == nil {
			return nil
		}
		if !errors.Is(err, ErrCodeTaken) {
			return err
		}
		// A unique violation aborts the surrounding transaction in Postgres, so the
		// retry cannot continue inside it. Surfacing the error lets the caller start
		// a clean transaction.
		return fmt.Errorf("ticket code collision: %w", err)
	}
	return errors.New("ticket: could not allocate a unique code")
}

// Validate resolves a code to VALID / ALREADY_USED / INVALID / NOT_YET_VALID /
// EXPIRED.
//
// It is strictly read-only. At a door the same code is routinely scanned more than
// once before an admin decides to admit anyone, and marking a ticket used is
// irreversible — so consuming a ticket needs its own explicit call.
//
// Precedence is INVALID, then ALREADY_USED, then the window, then VALID
// (spec 015 FR-018): a ticket that was already admitted reports that, even if it
// is also out of window, because that is the more useful thing to tell the admin.
func (s *Service) Validate(ctx context.Context, rawCode string) (ValidationResult, error) {
	code := NormalizeCode(rawCode)

	detail, err := s.repo.GetDetailByCode(ctx, code)
	if errors.Is(err, ErrNotFound) {
		// An unknown code is a normal answer at a door, not a server error.
		return ValidationResult{Result: ResultInvalid, TicketCode: code}, nil
	}
	if err != nil {
		return ValidationResult{}, err
	}

	result := ResultInvalid
	switch detail.Status {
	case StatusActive:
		// Only an otherwise-admissible ticket is worth checking a date against.
		// Putting the window check on this branch alone is what gives FR-018's
		// precedence for free.
		result = windowResult(detail, s.now())
	case StatusUsed:
		result = ResultAlreadyUsed
	case StatusRevoked:
		// A revoked ticket must not be admitted, and the door has no separate
		// action for it, so it reads as invalid.
		result = ResultInvalid
	}

	if result == ResultInvalid {
		return ValidationResult{Result: ResultInvalid, TicketCode: code}, nil
	}

	return ValidationResult{
		Result:         result,
		TicketCode:     detail.TicketCode,
		AttendeeName:   &detail.AttendeeName,
		TicketTypeName: &detail.TicketTypeName,
		EventName:      &detail.EventName,
		EventStart:     &detail.EventStart,
		EventEnd:       &detail.EventEnd,
	}, nil
}

// windowResult places an instant against a ticket type's admission window.
//
// Both endpoints are inclusive and there is no tolerance either side (spec 015
// FR-014): a holder presented one moment before the start is refused. That makes
// the event start the moment admission OPENS rather than showtime, which is what
// the admin form's labelling has to say.
func windowResult(detail Detail, at time.Time) string {
	switch {
	case at.Before(detail.EventStart):
		return ResultNotYetValid
	case at.After(detail.EventEnd):
		return ResultExpired
	default:
		return ResultValid
	}
}

// MarkUsed performs the irreversible ACTIVE -> USED transition.
//
// The distinction between 404 and 409 comes from the guarded update's row count
// plus a status read, so a ticket that exists but is not admissible is reported as
// a conflict rather than as missing.
func (s *Service) MarkUsed(ctx context.Context, rawCode string) (MarkUsedResponse, error) {
	code := NormalizeCode(rawCode)

	// Checked BEFORE the guarded UPDATE, not folded into it: that single
	// statement's row-count-based concurrency guarantee is load-bearing (two
	// simultaneous admits cannot both succeed) and must not grow a date
	// predicate. Hiding the button is not enforcement — this is (FR-017).
	detail, err := s.repo.GetDetailByCode(ctx, code)
	switch {
	case errors.Is(err, ErrNotFound):
		return MarkUsedResponse{}, apperr.NotFound(apperr.CodeTicketNotFound, notFoundMessage)
	case err != nil:
		return MarkUsedResponse{}, err
	}
	if detail.Status == StatusActive {
		if outcome := windowResult(detail, s.now()); outcome != ResultValid {
			return MarkUsedResponse{}, apperr.Conflict(apperr.CodeInvalidDateRange,
				fmt.Sprintf("This ticket admits between %s and %s; it cannot be admitted now.",
					detail.EventStart.Format(time.RFC3339), detail.EventEnd.Format(time.RFC3339)))
		}
	}

	applied, err := s.repo.MarkUsed(ctx, code)
	if err != nil {
		return MarkUsedResponse{}, err
	}
	if applied {
		s.log.InfoContext(ctx, "ticket marked used", "ticket_code", code)
		return MarkUsedResponse{TicketCode: code, Status: StatusUsed}, nil
	}

	status, err := s.repo.GetStatusByCode(ctx, code)
	if errors.Is(err, ErrNotFound) {
		return MarkUsedResponse{}, apperr.NotFound(apperr.CodeTicketNotFound, notFoundMessage)
	}
	if err != nil {
		return MarkUsedResponse{}, err
	}

	return MarkUsedResponse{}, apperr.Conflict(apperr.CodeAlreadyUsed,
		fmt.Sprintf("This ticket cannot be admitted: its status is %s.", status))
}

// Holder returns who a scanned ticket belongs to.
//
// It normalizes the code exactly as Validate does, so a scanner presenting the
// same string reaches the same row through either path — the alternative is a
// ticket that validates at the gate and is unrecognised at a booth.
func (s *Service) Holder(ctx context.Context, rawCode string) (Holder, error) {
	return s.repo.GetHolderByCode(ctx, NormalizeCode(rawCode))
}

// HolderByID is the same answer for a ticket already identified by id, which is
// how the booth award addresses the ticket its scan just returned.
func (s *Service) HolderByID(ctx context.Context, id uuid.UUID) (Holder, error) {
	return s.repo.GetHolderByID(ctx, id)
}

// EmailHoldsTicketAt reports whether an address attended an event.
func (s *Service) EmailHoldsTicketAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error) {
	return s.repo.EmailHoldsTicketAtEvent(ctx, eventID, email)
}

// MarkUsedAtGate admits a ticket on behalf of a gate keeper, for THEIR event
// only (spec 027 FR-141 to FR-143).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS IS SEPARATE FROM MarkUsed RATHER THAN A PARAMETER ON IT.
//
// MarkUsed is the Super Admin's cross-event path and must stay that way: FR-142
// keeps the existing console working unchanged. Adding an optional event to it
// would make the unscoped behaviour the DEFAULT and the scoped one opt-in, so a
// future caller forgetting the argument gets cross-event admission silently.
// Two functions, each unable to do the other's job, is the shape that cannot be
// got wrong by omission.
//
// A ticket from another event is refused as NOT FOUND, never as forbidden. A
// 403 would confirm the code exists somewhere, which is precisely what a gate
// keeper holding someone else's ticket must not learn.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) MarkUsedAtGate(ctx context.Context, rawCode string, eventID uuid.UUID) (MarkUsedResponse, error) {
	code := NormalizeCode(rawCode)

	detail, err := s.repo.GetDetailByCode(ctx, code)
	switch {
	case errors.Is(err, ErrNotFound):
		return MarkUsedResponse{}, apperr.NotFound(apperr.CodeTicketNotFound, notFoundMessage)
	case err != nil:
		return MarkUsedResponse{}, err
	}

	// Same event, or it does not exist as far as this gate is concerned.
	if detail.EventID != eventID {
		return MarkUsedResponse{}, apperr.NotFound(apperr.CodeTicketNotFound, notFoundMessage)
	}

	// FR-143: an already-used ticket is refused, and the refusal says WHEN.
	// Checked here rather than left to the guarded UPDATE's row count, because
	// only this path has the detail row that carries the time.
	if detail.Status == StatusUsed {
		return MarkUsedResponse{}, apperr.Conflict(apperr.CodeAlreadyUsed, alreadyUsedMessage(detail.UsedAt))
	}
	if detail.Status == StatusRevoked {
		return MarkUsedResponse{}, apperr.Conflict(apperr.CodeAlreadyUsed,
			"This ticket is not valid: it has been revoked.")
	}

	if outcome := windowResult(detail, s.now()); outcome != ResultValid {
		return MarkUsedResponse{}, apperr.Conflict(apperr.CodeInvalidDateRange,
			fmt.Sprintf("This ticket admits between %s and %s; it cannot be admitted now.",
				detail.EventStart.Format(time.RFC3339), detail.EventEnd.Format(time.RFC3339)))
	}

	applied, err := s.repo.MarkUsed(ctx, code)
	if err != nil {
		return MarkUsedResponse{}, err
	}
	if applied {
		s.log.InfoContext(ctx, "ticket admitted at the gate",
			"ticket_code", code, "event_id", eventID.String())
		return MarkUsedResponse{TicketCode: code, Status: StatusUsed}, nil
	}

	// The check above passed and the UPDATE still matched nothing, so a second
	// scanner admitted this ticket in between. That race is the whole reason
	// MarkTicketUsed is a single guarded statement, and the loser must be told
	// the same thing as anyone arriving late — not a generic failure.
	//
	// Re-read for the time rather than reusing the stale detail, whose UsedAt
	// was NULL-or-old when this call began.
	fresh, err := s.repo.GetDetailByCode(ctx, code)
	if err != nil {
		return MarkUsedResponse{}, apperr.Conflict(apperr.CodeAlreadyUsed, alreadyUsedMessage(nil))
	}
	return MarkUsedResponse{}, apperr.Conflict(apperr.CodeAlreadyUsed, alreadyUsedMessage(fresh.UsedAt))
}

// alreadyUsedMessage names the moment of admission when it is known.
//
// A ticket passed back over a fence is what this exists to catch, so the person
// on the gate needs something to act on — "two minutes ago" and "yesterday" call
// for different responses. The time is formatted in the event's own terms by the
// caller's locale, so this hands back RFC3339 and lets the surface render it.
func alreadyUsedMessage(at *time.Time) string {
	if at == nil {
		return "This ticket has already been used."
	}
	return fmt.Sprintf("This ticket has already been used, at %s.", at.Format(time.RFC3339))
}

// GateTicket is what a gate keeper sees before deciding to admit.
//
// It carries the status and, when that status is USED, the moment of
// admission — the two facts a person on the door acts on. It deliberately
// carries no order, no buyer and no pricing: a gate is a crowded place and a
// screen held up in one should not show a stranger's purchase.
type GateTicket struct {
	TicketCode   string     `json:"ticket_code"`
	Status       string     `json:"status"`
	AttendeeName string     `json:"attendee_name"`
	EventName    string     `json:"event_name"`
	TicketType   string     `json:"ticket_type_name"`
	UsedAt       *time.Time `json:"used_at"`
	// Admissible reports whether pressing admit would succeed right now. The
	// SERVER decides it, so the screen never has to reimplement the rule and
	// then disagree with the refusal it gets back.
	Admissible bool `json:"admissible"`
}

// LookupAtGate resolves a ticket for a gate keeper's status screen (FR-151).
//
// ─────────────────────────────────────────────────────────────────────────────
// A READ. IT ADMITS NOBODY.
//
// The gate keeper's flow is scan → see the status → press to admit, and the
// split is what makes the route safe: a refresh, a prefetch or a restored tab
// re-runs this and changes nothing. Folding the admission into the page load —
// which is what a scanner navigating straight to a write would amount to —
// would admit a holder nobody scanned.
//
// Scoped to the actor's event and refused as NOT FOUND otherwise, exactly as
// MarkUsedAtGate is: a stranger's ticket must not be confirmed to exist
// elsewhere, and the read must not be a way around the write's own scoping.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) LookupAtGate(ctx context.Context, rawCode string, eventID uuid.UUID) (GateTicket, error) {
	detail, err := s.repo.GetDetailByCode(ctx, NormalizeCode(rawCode))
	switch {
	case errors.Is(err, ErrNotFound):
		return GateTicket{}, apperr.NotFound(apperr.CodeTicketNotFound, notFoundMessage)
	case err != nil:
		return GateTicket{}, err
	}
	if detail.EventID != eventID {
		return GateTicket{}, apperr.NotFound(apperr.CodeTicketNotFound, notFoundMessage)
	}

	used := detail.Status == StatusUsed
	return GateTicket{
		TicketCode:   detail.TicketCode,
		Status:       detail.Status,
		AttendeeName: detail.AttendeeName,
		EventName:    detail.EventName,
		TicketType:   detail.TicketTypeName,
		// Only meaningful for a USED ticket; nil otherwise, so a screen cannot
		// print an admission time for someone who has not been admitted.
		UsedAt: usedAt(used, detail.UsedAt),
		// The window is part of the answer: a ticket for tomorrow is ACTIVE and
		// still not admissible today, and a screen that offered the button
		// would be promising something the API refuses.
		Admissible: detail.Status == StatusActive &&
			windowResult(detail, s.now()) == ResultValid,
	}, nil
}

func usedAt(used bool, at *time.Time) *time.Time {
	if !used {
		return nil
	}
	return at
}
