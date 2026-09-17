// Package points owns visitor point balances, the ledger that is their record,
// and the interactions that move them.
//
// Constitution Principle XI governs everything here. Three of its rules shape
// the types below rather than merely constraining the code that uses them:
//
//   - The ledger is the record and a balance is derived. Anything that returns
//     a balance can be recomputed from ledger entries alone.
//   - The transaction amount is never persisted. RecordSale takes an amount and
//     no type in this package carries one afterwards.
//   - Entries are never updated or deleted. There is no type here describing a
//     mutation of an entry, because there is no such operation.
//
// It imports no other domain. Ticket and holder data arrive through an
// interface the composition root satisfies (Principle II).
package points

import (
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// Ledger sources — the closed set of Principle XI. The fourth,
// VISITOR_SUBMISSION, is a visitor's own story submission (spec 029) and the
// only one a non-staff party can trigger; a fifth requires amending the
// constitution.
const (
	SourceTenantSale        = "TENANT_SALE"
	SourceBoothAward        = "BOOTH_AWARD"
	SourceAdminAdjustment   = "ADMIN_ADJUSTMENT"
	SourceVisitorSubmission = "VISITOR_SUBMISSION"
)

var (
	// ErrAwardLimitReached reports that this booth has already awarded this
	// ticket as many times as it is configured to. The database decides this,
	// not a count read beforehand.
	ErrAwardLimitReached = errors.New("points: booth award limit reached for this ticket")

	// ErrBelowMinimum reports a sale under the event's minimum transaction
	// amount. Refused by the API independently of any disabled browser control.
	ErrBelowMinimum = errors.New("points: transaction below the event minimum")

	// ErrNotFound reports that no row matched.
	ErrNotFound = errors.New("points: not found")
)

// BoothAward is what one booth awards and how often it may award it.
type BoothAward struct {
	BoothID  uuid.UUID
	EventID  uuid.UUID
	Name     string
	IsActive bool

	// Points is already resolved: the booth's own override where it has one,
	// the event default where it does not. The caller never sees the NULL, so
	// it can never mistake "inherit" for "nothing".
	Points decimal.Decimal

	// Override is the booth's own award value, nil when it inherits. Carried
	// alongside the resolved Points because an editor must show which of the two
	// states it is in: "10, inherited" and "10, set here" are different, and a
	// screen rendering them identically cannot be used to clear one.
	Override *decimal.Decimal

	// Limit is how many times ONE ticket may be awarded at THIS booth WITHIN
	// ONE PERIOD. nil means unlimited.
	//
	// Already resolved against the event (FR-070): INHERIT has been followed,
	// UNLIMITED has become nil, FIXED has been read. A caller never sees the
	// mode — except through LimitMode, which exists only so an editor can tell
	// inherited from set-here.
	Limit     *int32
	LimitMode string

	// Period is LIFETIME, DAY, WEEK or MONTH, resolved against the event. It is
	// what Limit is counted within, and what a refusal must name (FR-100).
	Period string
}

// Award limit modes. Named states rather than an overloaded NULL — see
// migration 000020's header for the history that made that necessary.
const (
	LimitInherit   = "INHERIT"
	LimitUnlimited = "UNLIMITED"
	LimitFixed     = "FIXED"
)

// Upload is one stored object's metadata, for every purpose.
//
// It carries no event and no tenant, and that absence is the design: `RefID`
// names what CLAIMED the upload — a transaction for a proof, an event for a
// brand asset — and is nil until the owning change is saved. A nil RefID is an
// orphan: unreachable from every surface and swept.
//
// The owning event is RESOLVED from the type rather than read from a field; see
// Repository.EventOwning for why it is not parsed out of the key either.
type Upload struct {
	ID        uuid.UUID
	ObjectKey string
	Type      objectstore.Type
	RefID     *uuid.UUID

	ContentType string
	// FileSizeBytes is nil until the store reports it after upload.
	FileSizeBytes *int64
	CreatedAt     time.Time
}

// Entry is one ledger row: what moved, for whom, by whose hand, and under which
// rule.
type Entry struct {
	ID      uuid.UUID
	EventID uuid.UUID

	// Email is the canonical form — trimmed and lower-cased. Balances key on it
	// rather than on a ticket, so several tickets sharing a holder address form
	// one balance and one competitor.
	Email string

	// TicketID is the ticket the interaction came through; unset for an admin
	// adjustment, which is made against a person and not through any ticket.
	TicketID *uuid.UUID

	Source   string
	TenantID *uuid.UUID
	BoothID  *uuid.UUID

	// Delta is signed and may be negative or zero: an admin adjustment is
	// unrestricted in either direction.
	Delta        decimal.Decimal
	BalanceAfter decimal.Decimal

	// CreatedBy names the STAFF author, and only a staff source has one. A
	// VISITOR_SUBMISSION leaves it nil: the visitor it names is the entry's own
	// Email plus StorySubmissionID, and inventing a staff author would lie in the
	// audit trail (Principle XI). The database refuses either mistake
	// (visitor_point_ledger_author).
	CreatedBy     *uuid.UUID
	TransactionID *uuid.UUID

	// StorySubmissionID is the submission a VISITOR_SUBMISSION credits for
	// (spec 029). Set on that source and on no other.
	StorySubmissionID *uuid.UUID

	// AppliedStepAmount and AppliedPointsPerStep record the rule IN FORCE when
	// this figure was produced. Without them the arithmetic becomes
	// unverifiable the moment an admin edits the configuration. Both unset for
	// a fixed booth award and for an adjustment, neither of which applies a
	// rule.
	AppliedStepAmount    *decimal.Decimal
	AppliedPointsPerStep *decimal.Decimal

	// Reverses names the entry this one CANCELS, and is set only by a reversal
	// (FR-186). It is the booth equivalent of `tenant_transactions.voided_at`,
	// carried here rather than on the entry being reversed because that entry
	// is append-only and a booth award has no row of its own to stamp.
	//
	// A partial UNIQUE index makes one reversal per entry the database's rule:
	// setting this on an entry that is already reversed fails the INSERT, and
	// that failure is how a second removal is refused. There is deliberately no
	// "already reversed?" read anywhere.
	Reverses *uuid.UUID

	Reason    string
	CreatedAt time.Time
}

// Balance is a visitor's standing at one event: derived from the ledger, and
// permitted to be negative.
type Balance struct {
	EventID     uuid.UUID
	Email       string
	VisitorName string
	Points      decimal.Decimal
}

// TenantSale is ONE of a tenant's sales, as an Admin's Overview tab lists it
// (spec 027 FR-180).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE ONLY DTO IN THIS SYSTEM CARRYING A TRANSACTION AMOUNT.
//
// Constitution Principle XI v8.0.0 admits exactly one reader for the figure and
// this is its shape. What keeps merchant revenue invisible is no longer the
// absence of a column, nor the absence of a reader, but the shape of THIS
// struct: one sale, its own amount. There is deliberately no total, no sum and
// no average beside it, here or on anything that embeds it. Adding one is the
// thing the principle still forbids.
//
// Anything else growing an `Amount` field is a defect, and
// `no_amount_test.go` is what says so.
// ─────────────────────────────────────────────────────────────────────────────
type TenantSale struct {
	ID uuid.UUID
	// The ledger entry this sale wrote. A receipt is read through the existing
	// per-entry proof path (FR-094), so the row carries the id that path takes.
	EntryID   uuid.UUID
	CreatedAt time.Time
	Amount    decimal.Decimal
	Points    decimal.Decimal

	// Who earned it, resolved from the ledger entry the sale wrote rather than
	// from the ticket, so this and the leaderboard cannot disagree.
	Email    string
	Username string

	// Whether a receipt was attached. NOT a URL: a proof is read through a
	// short-lived presigned credential minted when an admin asks for one row's
	// receipt (FR-094), never as an address sitting in a list response for
	// every row of every page.
	HasReceipt bool
}

// VoidRequest is an Admin reversing one sale (spec 027 FR-184).
type VoidRequest struct {
	EventID  uuid.UUID
	TenantID uuid.UUID
	SaleID   uuid.UUID

	// The Admin doing it. Every ledger entry names its author and a void
	// produces one, so this is not optional.
	Admin uuid.UUID
}

// ReverseAwardRequest removes one booth award from a booth's Activity list
// (spec 027 FR-186).
//
// EntryID is a `visitor_point_ledger` id, not a row in some awards table: a
// booth award IS a ledger entry, and that is why the request addresses one.
// BoothID is carried as well as the entry id so the lookup is scoped rather
// than trusted — an entry from another booth must find nothing.
type ReverseAwardRequest struct {
	EventID uuid.UUID
	BoothID uuid.UUID
	EntryID uuid.UUID

	Admin uuid.UUID
}

// TicketHolder is what this domain needs to know about a scanned ticket.
//
// It is deliberately narrow. The ticket domain's own validation answers five
// outcomes and knows about sale windows; this asks a different, smaller
// question — who is this, and may they be credited — and the narrowness is what
// keeps the two from being confused for one another.
type TicketHolder struct {
	TicketID   uuid.UUID
	TicketCode string
	EventID    uuid.UUID

	// Email is canonical, and may be a placeholder: attendees.email is nullable
	// and blank holder addresses are an exercised path, so points must still
	// have a key to credit.
	Email string
	Name  string

	// Admitted is TRUE only for a ticket a gate keeper has scanned in.
	//
	// It is the precondition for earning anything (spec 027, migration 000026):
	// the flow the event runs is gate first, then till and booth. Carried as a
	// BOOLEAN rather than as the status name because this domain has exactly one
	// question to ask of the status, and a name here would invite a second —
	// points branching on REVOKED versus ACTIVE is the gate's rulebook leaking
	// into a place that must not own it (Principle II).
	Admitted bool
}
