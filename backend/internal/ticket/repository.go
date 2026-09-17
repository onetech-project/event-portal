package ticket

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/manjo/ticketing/backend/internal/ticket/ticketsql"
)

// Sentinel errors this domain reports to its service layer.
var (
	// ErrNotFound reports that no ticket matched the code.
	ErrNotFound = errors.New("ticket: not found")
	// ErrCodeTaken reports a unique-violation on tickets.ticket_code, which the
	// generator answers by drawing a fresh code.
	ErrCodeTaken = errors.New("ticket: code already taken")
)

const uniqueViolation = "23505"

// Repository is the only place in the codebase that talks to the tickets table.
type Repository struct {
	queries *ticketsql.Queries
}

// NewRepository builds a repository over a pool or any other DBTX.
func NewRepository(dbtx ticketsql.DBTX) *Repository {
	return &Repository{queries: ticketsql.New(dbtx)}
}

// CreateTicket inserts one ACTIVE ticket inside the caller's transaction, so a
// partially-issued order can never be committed.
func (r *Repository) CreateTicket(ctx context.Context, tx pgx.Tx, code string, orderID, attendeeID uuid.UUID) error {
	_, err := r.queries.WithTx(tx).CreateTicket(ctx, ticketsql.CreateTicketParams{
		TicketCode: code,
		OrderID:    orderID,
		AttendeeID: attendeeID,
	})
	if isUniqueViolation(err) {
		return ErrCodeTaken
	}
	if err != nil {
		return fmt.Errorf("create ticket: %w", err)
	}
	return nil
}

// GetDetailByCode looks a ticket up by its exact, already-normalized code.
//
// The predicate is a plain equality so idx_tickets_ticket_code is used. Callers
// must normalize their input first (see NormalizeCode) — the column is never
// wrapped in UPPER(), which would defeat that index.
func (r *Repository) GetDetailByCode(ctx context.Context, code string) (Detail, error) {
	row, err := r.queries.GetTicketDetailByCode(ctx, code)
	if errors.Is(err, pgx.ErrNoRows) {
		return Detail{}, ErrNotFound
	}
	if err != nil {
		return Detail{}, fmt.Errorf("get ticket detail: %w", err)
	}

	return Detail{
		TicketCode:     row.TicketCode,
		Status:         row.Status,
		AttendeeName:   strv(row.AttendeeName),
		TicketTypeName: row.TicketTypeName,
		EventName:      row.EventName,
		EventStart:     row.EventStart,
		EventEnd:       row.EventEnd,
		EventID:        row.EventID,
		// `validated_at` since migration 000051, NOT `updated_at` (FR-263).
		//
		// Invalid — therefore nil — in two ordinary cases, and the gate's refusal
		// message has to read in both: a ticket that was never admitted, and one
		// admitted before the column existed. The migration backfills nothing, so
		// the second set is permanent rather than transitional.
		UsedAt: timePtr(row.ValidatedAt),
	}, nil
}

// timePtr narrows a nullable timestamp to the pointer the DTOs carry.
//
// The domain says "absent" with a nil pointer rather than exposing pgtype
// through its own types, which is Principle III applied to a scalar: the storage
// library's nullable wrapper is a storage detail.
func timePtr(ts pgtype.Timestamptz) *time.Time {
	if !ts.Valid {
		return nil
	}
	t := ts.Time
	return &t
}

// GetStatusByCode returns a ticket's current status.
func (r *Repository) GetStatusByCode(ctx context.Context, code string) (string, error) {
	status, err := r.queries.GetTicketStatusByCode(ctx, code)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", fmt.Errorf("get ticket status: %w", err)
	}
	return status, nil
}

// MarkUsed performs the ACTIVE -> USED transition and reports whether it applied,
// and when.
//
// It is a single guarded UPDATE, so two admins scanning the same ticket at the
// same moment cannot both be told they admitted it. A false result means the
// ticket was not ACTIVE (already used, revoked, or nonexistent); the caller
// distinguishes those by reading the status.
//
// `admittedAt` is the stored `validated_at`, returned by the same statement
// rather than read afterwards, and is zero when nothing applied. It is what the
// leaderboard orders a zero-point participant by (spec 029 FR-009).
//
// `admittedBy` is stamped into `validated_by` (FR-268) and may be invalid: a
// caller with no actor resolver records no scanner, which renders as a hyphen
// and is indistinguishable from a ticket admitted before migration 000051.
func (r *Repository) MarkUsed(ctx context.Context, code string, admittedBy uuid.NullUUID) (applied bool, admittedAt time.Time, err error) {
	stamped, err := r.queries.MarkTicketUsed(ctx, ticketsql.MarkTicketUsedParams{
		TicketCode:  code,
		ValidatedBy: admittedBy,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return false, time.Time{}, nil
	}
	if err != nil {
		return false, time.Time{}, fmt.Errorf("mark ticket used: %w", err)
	}
	return true, stamped.Time, nil
}

// ListByOrderID returns every ticket issued for an order, used when rendering (or
// re-rendering) the buyer's PDF.
func (r *Repository) ListByOrderID(ctx context.Context, orderID uuid.UUID) ([]Record, error) {
	rows, err := r.queries.ListTicketsByOrderID(ctx, orderID)
	if err != nil {
		return nil, fmt.Errorf("list tickets: %w", err)
	}

	out := make([]Record, 0, len(rows))
	for _, row := range rows {
		out = append(out, Record{
			ID:         row.ID,
			TicketCode: row.TicketCode,
			AttendeeID: row.AttendeeID,
			Status:     row.Status,
		})
	}
	return out, nil
}

// ListDetailsByOrderID returns everything the ticket PDF prints for an order, in
// one query. Used for the initial post-payment delivery and for every admin
// resend, which is why it reads the stored codes rather than generating any.
func (r *Repository) ListDetailsByOrderID(ctx context.Context, orderID uuid.UUID) ([]FullDetail, error) {
	rows, err := r.queries.ListTicketDetailsByOrderID(ctx, orderID)
	if err != nil {
		return nil, fmt.Errorf("list ticket details: %w", err)
	}

	out := make([]FullDetail, 0, len(rows))
	for _, row := range rows {
		out = append(out, FullDetail{
			TicketCode:     row.TicketCode,
			Status:         row.Status,
			AttendeeName:   strv(row.AttendeeName),
			AttendeeEmail:  strv(row.AttendeeEmail),
			TicketTypeName: row.TicketTypeName,
			EventName:      row.EventName,
			Venue:          row.Venue,
			EventStart:     row.EventStart,
			EventEnd:       row.EventEnd,
		})
	}
	return out, nil
}

// CountByOrderID reports how many tickets an order already has, letting the
// post-payment path skip regeneration for an order that was already processed.
func (r *Repository) CountByOrderID(ctx context.Context, orderID uuid.UUID) (int, error) {
	total, err := r.queries.CountTicketsByOrderID(ctx, orderID)
	if err != nil {
		return 0, fmt.Errorf("count tickets: %w", err)
	}
	return int(total), nil
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == uniqueViolation
}

// strv unwraps a nullable text column for display. Attendee identity became
// nullable in 008 (empty booking slots), but every ticket is issued only after
// checkout completed the slot, so nil here is a display fallback, not a state.
func strv(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// GetHolderByID returns who a ticket belongs to, addressed by id.
//
// The booth award identifies its ticket by id rather than by code: the scan
// that precedes it already returned one, and re-sending the code would let the
// two steps disagree about which ticket is being credited.
func (r *Repository) GetHolderByID(ctx context.Context, id uuid.UUID) (Holder, error) {
	row, err := r.queries.GetTicketHolderByID(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return Holder{}, ErrNotFound
	}
	if err != nil {
		return Holder{}, fmt.Errorf("get ticket holder by id: %w", err)
	}
	return holderFrom(row.ID, row.TicketCode, row.Status, row.EventID, row.AttendeeName, row.AttendeeEmail), nil
}

// GetHolderByCode returns who a ticket belongs to. The code must already be
// normalized by the caller, as every other lookup here requires.
func (r *Repository) GetHolderByCode(ctx context.Context, code string) (Holder, error) {
	row, err := r.queries.GetTicketHolderByCode(ctx, code)
	if errors.Is(err, pgx.ErrNoRows) {
		return Holder{}, ErrNotFound
	}
	if err != nil {
		return Holder{}, fmt.Errorf("get ticket holder by code: %w", err)
	}

	return holderFrom(row.ID, row.TicketCode, row.Status, row.EventID, row.AttendeeName, row.AttendeeEmail), nil
}

// holderFrom assembles a Holder from either lookup's row.
//
// Both attendee columns are nullable and both are dereferenced defensively
// rather than assumed: a blank name or address is a real state here, not a
// broken row. Shared so the two lookups cannot start disagreeing about that.
func holderFrom(id uuid.UUID, code, status string, eventID uuid.UUID, name, email *string) Holder {
	holder := Holder{TicketID: id, TicketCode: code, Status: status, EventID: eventID}
	if name != nil {
		holder.AttendeeName = *name
	}
	if email != nil {
		holder.AttendeeEmail = *email
	}
	return holder
}

// EmailHoldsTicketAtEvent reports whether an address holds a ticket at an event.
//
// Read by the `points` domain through an injected interface, to refuse an
// adjustment for someone who never attended (spec 027 FR-114).
func (r *Repository) EmailHoldsTicketAtEvent(ctx context.Context, eventID uuid.UUID, email string) (bool, error) {
	holds, err := r.queries.EmailHoldsTicketAtEvent(ctx, ticketsql.EmailHoldsTicketAtEventParams{
		EventID: eventID,
		Email:   &email,
	})
	if err != nil {
		return false, fmt.Errorf("check ticket for email: %w", err)
	}
	return holds, nil
}

// EmailHoldsLiveTicketAt reports whether an address holds an ACTIVE or USED
// ticket at an event — the visitor surface's "may this email be a visitor here"
// (spec 029). A revoked ticket does not count.
func (r *Repository) EmailHoldsLiveTicketAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error) {
	holds, err := r.queries.EmailHoldsLiveTicketAt(ctx, ticketsql.EmailHoldsLiveTicketAtParams{
		EventID: eventID,
		Email:   email,
	})
	if err != nil {
		return false, fmt.Errorf("check live ticket for email: %w", err)
	}
	return holds, nil
}

// EmailAdmittedAt reports whether any ticket an address holds at an event has
// been admitted at the gate (spec 029 FR-047).
func (r *Repository) EmailAdmittedAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error) {
	admitted, err := r.queries.EmailAdmittedAt(ctx, ticketsql.EmailAdmittedAtParams{
		EventID: eventID,
		Email:   email,
	})
	if err != nil {
		return false, fmt.Errorf("check admission for email: %w", err)
	}
	return admitted, nil
}
