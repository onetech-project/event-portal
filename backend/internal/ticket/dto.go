package ticket

import (
	"time"

	"github.com/google/uuid"
)

// Validation results returned by the admin door flow.
//
// NotYetValid and Expired (spec 015) are separate values rather than one
// OUT_OF_WINDOW because the not-yet/passed decision is the SERVER's to make: a
// gate device's clock is the least trustworthy in the system, and letting the
// result card derive the wording by comparing the window to its own clock would
// hand that decision to it.
const (
	ResultValid       = "VALID"
	ResultAlreadyUsed = "ALREADY_USED"
	ResultInvalid     = "INVALID"
	ResultNotYetValid = "NOT_YET_VALID"
	ResultExpired     = "EXPIRED"
)

// Why the gate keeper's read found a ticket it cannot admit right now (spec 028
// FR-151, research Decision 29).
//
// A separate set from the Result values above, although three names coincide:
// those answer the Super Admin's door, where REVOKED reads as INVALID because
// that door has no separate action for it. The gate screen tells the two apart —
// "revoked" and "not a ticket here" are different things to say to a visitor.
const (
	RefusalAlreadyUsed = "ALREADY_USED"
	RefusalRevoked     = "REVOKED"
	RefusalNotYetValid = "NOT_YET_VALID"
	RefusalExpired     = "EXPIRED"
)

// Ticket statuses, matching the seeded NAMES in master_ticket_status
// (migration 000026, which replaced tickets.status and the CHECK it carried
// with a lookup id).
//
// Still names rather than ids: every query resolves the name through the lookup
// in SQL, so the seeded ids stay a schema contract that nothing in Go repeats.
const (
	StatusActive  = "ACTIVE"
	StatusUsed    = "USED"
	StatusRevoked = "REVOKED"
)

// Detail is the internal joined view of a ticket. It is never returned directly —
// each endpoint projects only the fields its own contract allows.
type Detail struct {
	TicketCode     string
	Status         string
	AttendeeName   string
	TicketTypeName string
	EventName      string
	// The admission window of the ticket type this ticket was issued from
	// (spec 015). Both endpoints inclusive; no grace period either side.
	EventStart time.Time
	EventEnd   time.Time

	// EventID is which event owns the ticket, for the gate keeper's
	// same-event check (FR-142).
	EventID uuid.UUID

	// UsedAt is meaningful ONLY when Status is USED, where it is the moment of
	// admission.
	//
	// IT READS `tickets.validated_at` SINCE MIGRATION 000051 (spec 027 FR-263),
	// not `updated_at`. The two were interchangeable for as long as admission was
	// the only write that touched an attendee's ticket, and that stopped being
	// true when the attendee list began sorting on the admission moment: any
	// later write moves `updated_at` without admitting anybody.
	//
	// A POINTER because the column is nullable, and it is nil in TWO ordinary
	// cases rather than one: a ticket never admitted, and a ticket admitted
	// BEFORE 000051. The migration backfills nothing — `updated_at` on a revoked
	// ticket holds the revocation, so copying it would date the admission to the
	// moment the ticket was withdrawn — so the second set is permanent.
	//
	// The gate must still refuse such a ticket. It just cannot say when, which is
	// why the refusal message is built around a present time rather than
	// assuming one.
	UsedAt *time.Time
}

// FullDetail extends Detail with the event context printed on a ticket PDF.
// AttendeeEmail is the holder's delivery address (spec 011): the notification
// domain groups an order's tickets by it for per-holder emails. Empty for
// pre-008 rows whose slot was never filled.
type FullDetail struct {
	TicketCode     string
	Status         string
	AttendeeName   string
	AttendeeEmail  string
	TicketTypeName string
	EventName      string
	Venue          string
	// The admission window of the ticket TYPE this ticket was issued from, not
	// the parent event's dates (spec 015 FR-011). The venue above is still the
	// event's — only the date moved.
	EventStart time.Time
	EventEnd   time.Time
}

// Record is the internal view of a tickets row.
type Record struct {
	ID         uuid.UUID
	TicketCode string
	AttendeeID uuid.UUID
	Status     string
}

// Holder is who a scanned ticket belongs to, for a caller that needs the
// identity rather than the admission decision.
//
// It exists for the points domain, which reaches it through an interface the
// composition root satisfies (Principle II). It is deliberately NOT
// ValidationResult: that answers "may this person come in", weighing a sale
// window and five outcomes, and points asks a different, narrower question —
// who is this, and may they be credited. Conflating the two would let a change
// to the gate's rules silently change who earns points.
//
// AttendeeEmail may be EMPTY: attendees.email is nullable and blank holder
// addresses are a path this product exercises. The caller decides what to do
// about that; this type does not invent an address.
type Holder struct {
	TicketID      uuid.UUID
	TicketCode    string
	Status        string
	EventID       uuid.UUID
	AttendeeName  string
	AttendeeEmail string
}

// ValidateRequest is the admin validate body (POST /api/v1/admin/tickets/validate).
type ValidateRequest struct {
	Code string `json:"code"`
}

// ValidationResult is the admin validate response. The three detail fields are
// null when the result is INVALID, so an unknown code discloses nothing.
type ValidationResult struct {
	Result         string  `json:"result"`
	TicketCode     string  `json:"ticket_code"`
	AttendeeName   *string `json:"attendee_name"`
	TicketTypeName *string `json:"ticket_type_name"`
	EventName      *string `json:"event_name"`
	// The window this ticket does apply to, so an out-of-window refusal can name
	// the right day rather than merely turning the holder away (spec 015 FR-016).
	// Nil on INVALID, which discloses nothing about an unknown code (FR-019).
	EventStart *time.Time `json:"event_start"`
	EventEnd   *time.Time `json:"event_end"`
}

// MarkUsedResponse is the body of POST /api/v1/admin/tickets/:code/use.
type MarkUsedResponse struct {
	TicketCode string `json:"ticket_code"`
	Status     string `json:"status"`
}
