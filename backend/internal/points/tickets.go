package points

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"
)

// ErrTicketNotFound reports that no ticket matched the scanned code.
var ErrTicketNotFound = errors.New("points: ticket not found")

// Tickets is the ticket data this domain needs and does not own.
//
// Declared HERE, by the consumer, and satisfied by an adapter in cmd/api — the
// one package allowed to see both domains (Principle II). The points domain
// never imports internal/ticket, so the two can be lifted apart later without
// untangling an import graph.
//
// It is deliberately one narrow method. The ticket domain's own validation
// answers a bigger question — five outcomes, weighed against an admission
// window — and points asks a smaller one: who is this, and may they be
// credited. Widening this interface to reuse that answer would couple who earns
// points to the rules of the gate.
type Tickets interface {
	// HolderOf resolves a scanned code. It returns ErrTicketNotFound for an
	// unknown code, which is a normal answer at a booth rather than a fault.
	HolderOf(ctx context.Context, rawCode string) (TicketHolder, error)

	// HolderByID resolves a ticket already identified by id, which is how the
	// booth award addresses the ticket its own scan just returned. Same errors,
	// same narrowness — this is the same question asked with a different key,
	// not a second question.
	HolderByID(ctx context.Context, id uuid.UUID) (TicketHolder, error)

	// HoldsTicketAt reports whether an address attended an event at all.
	//
	// The one question this domain asks that is not about a specific ticket. An
	// admin adjustment targets an EMAIL, and a balance exists only for someone
	// who attended (FR-114) — so without this an adjustment could invent a
	// balance, and a competitor, for a person who was never there.
	HoldsTicketAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error)

	// HoldsLiveTicketAt reports whether an address holds an ACTIVE or USED
	// ticket at an event — the visitor surface's "may this email be a visitor
	// here" (spec 029 research R5). Narrower than HoldsTicketAt on purpose: a
	// withdrawn ticket may still be corrected by an admin, but does not admit a
	// visitor.
	HoldsLiveTicketAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error)

	// AdmittedAt reports whether any ticket an address holds at an event has been
	// through the gate. Per ADDRESS, because a story submission belongs to the
	// email rather than to a ticket (spec 029 FR-047).
	AdmittedAt(ctx context.Context, eventID uuid.UUID, email string) (bool, error)
}

// CanonicalEmail is the form every balance and ledger row keys on: trimmed and
// lower-cased.
//
// Balances key on the ADDRESS rather than on a ticket, so "Ada@Example.com "
// and "ada@example.com" must be one competitor and not two. Doing this in one
// exported function rather than at each call site is what keeps that true —
// a single missed ToLower would silently split someone's points across two
// balances, and nothing would report it as an error.
func CanonicalEmail(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

// PlaceholderEmail is the key used when a ticket has no holder address.
//
// attendees.email is nullable and blank holder addresses are an exercised path,
// so points still needs somewhere to put the credit (FR-077). It is derived
// from the ticket id, which makes it unique per ticket: the alternative — one
// shared placeholder — would merge every anonymous holder at an event into a
// single balance, and put whoever that is at the top of the leaderboard.
//
// The domain is `invalid.` per RFC 6761, which is reserved precisely so it can
// never resolve to a real address and can never be delivered to.
func PlaceholderEmail(ticketID uuid.UUID) string {
	return "ticket-" + ticketID.String() + "@ticket.invalid"
}

// KeyFor returns the balance key for a holder: their canonical address, or a
// per-ticket placeholder when they have none.
func KeyFor(h TicketHolder) string {
	if email := CanonicalEmail(h.Email); email != "" {
		return email
	}
	return PlaceholderEmail(h.TicketID)
}

// IsPlaceholderEmail reports whether a key was invented for a ticket with no
// holder address, so a screen can present it as absent rather than showing a
// visitor an address they would not recognise.
func IsPlaceholderEmail(email string) bool {
	return strings.HasSuffix(email, "@ticket.invalid")
}
