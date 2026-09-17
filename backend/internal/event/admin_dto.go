package event

import (
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/money"
)

// Event statuses, matching the CHECK constraint on events.status.
const (
	StatusDraft     = "DRAFT"
	StatusPublished = "PUBLISHED"
	StatusCompleted = "COMPLETED"
)

// slugPattern keeps slugs URL-safe: they appear directly in /events/:slug.
var slugPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

// EventAdminView is an event as the admin dashboard sees it — all statuses, unlike
// the guest-facing view.
type EventAdminView struct {
	ID          uuid.UUID `json:"id"`
	Name        string    `json:"name"`
	Slug        string    `json:"slug"`
	Description *string   `json:"description"`
	Venue       string    `json:"venue"`
	Address     string    `json:"address"`
	StartDate   time.Time `json:"start_date"`
	EndDate     time.Time `json:"end_date"`
	BannerURL   *string   `json:"banner_url"`
	Status      string    `json:"status"`
	Scale       *int64    `json:"scale"`
	// BrandPrimaryColor is the event's own colour, or null for "the design
	// system's palette" — a state that must stay expressible (FR-057).
	//
	// READ-ONLY on this payload. It is written through the brand routes, never
	// by the event editor: that form saves name, dates and status together, and
	// a colour folded into it would change every workspace at the event on a
	// save of something else. Added 2026-09-11 so the detail page's Brand tab
	// has a source — a SUPER ADMIN has no session event to read it from, which
	// is how `/admin/event` gets it.
	BrandPrimaryColor *string    `json:"brand_primary_color"`
	CreatedAt         *time.Time `json:"created_at"`
	UpdatedAt         *time.Time `json:"updated_at"`
}

// EventAdminDetail adds the event's ticket types to the admin view.
type EventAdminDetail struct {
	EventAdminView
	TicketTypes []TicketTypeAdminView `json:"ticket_types"`
}

// SoldBucket is one order status's share of the units ordered against a ticket
// type or package. Derived at read time, never stored (constitution, Critical
// Data Flow Rules).
//
// It is a count of units, never an amount of money. Registration-originated units
// are free and still counted here; a surface that needs to say whether money moved
// reads the ticket type's IsVisible flag, not this (spec 025 FR-015, FR-017).
type SoldBucket struct {
	// Status is the master-list NAME, e.g. "PAID". Never an id.
	Status string `json:"status"`
	// Units is how many units sit in this bucket. Zero-filled, so a status with
	// nothing in it renders as 0 rather than vanishing (FR-009).
	Units int `json:"units"`
	// HoldsInventory reports whether these units currently reserve quota, which is
	// what stops an operator subtracting released units from remaining quota a
	// second time (FR-007).
	HoldsInventory bool `json:"holds_inventory"`
}

// statusHoldsInventory classifies a status against the quota contract: checkout
// decrements at PENDING, settlement keeps the seats, and cancel/expire/deny/
// failure hand them back.
//
// order_statuses stores a name and an active flag and nothing about quota, so this
// is domain knowledge rather than data. An unrecognised status therefore defaults
// to NOT holding: it still appears in the breakdown with its units counted, so the
// sum invariant holds, but it makes no claim about reserved seats that nobody has
// verified (spec 025 R-008).
func statusHoldsInventory(status string) bool {
	switch status {
	case "PENDING", "PAID":
		return true
	default:
		return false
	}
}

// buildSoldBreakdown turns the order domain's sparse per-status counts into the
// full, ordered bucket set a surface renders.
//
// `statuses` is the master list in id order and drives both completeness and
// order; `counts` carries only the statuses that had units. Every status yields a
// bucket, so the buckets always sum to total units ordered (FR-010, FR-011).
func buildSoldBreakdown(statuses []string, counts map[string]int) []SoldBucket {
	buckets := make([]SoldBucket, 0, len(statuses))
	for _, status := range statuses {
		buckets = append(buckets, SoldBucket{
			Status:         status,
			Units:          counts[status],
			HoldsInventory: statusHoldsInventory(status),
		})
	}
	return buckets
}

// TicketTypeAdminView is a ticket type as the admin dashboard sees it.
//
// Quota is the REMAINING quota — the same live counter guest checkout decrements
// and cancel/expire/deny/failure restore. It is not an original allocation, and
// the admin UI must label it "Sisa Kuota / Remaining Quota" (constitution,
// Critical Data Flow Rules).
//
// SoldByStatus is derived from order_items, attributed by the status of the order
// each line belongs to, and read-only; it is supplied for context and ignored if a
// client sends it back. It replaced a single merged `sold` figure that counted
// unpaid holds and released orders as sales (spec 025).
type TicketTypeAdminView struct {
	ID      uuid.UUID `json:"id"`
	EventID uuid.UUID `json:"event_id"`
	Name    string    `json:"name"`
	// Description replaces the booking card's standard non-refundable notice.
	Description *string     `json:"description"`
	Price       money.Money `json:"price"`
	Quota       int32       `json:"quota"`
	// SoldByStatus carries one bucket per order status, in master-list order. It
	// is NOT summable against Quota: Quota is what remains, and the released
	// buckets already handed their seats back (FR-007).
	SoldByStatus []SoldBucket `json:"sold_by_status"`
	SalesStart   time.Time    `json:"sales_start"`
	SalesEnd     time.Time    `json:"sales_end"`
	// EventStart/EventEnd bound when a ticket of this type ADMITS its holder, as
	// opposed to when it may be bought (spec 015). The admin event page derives
	// its stranded-window warning by comparing these against the parent event's
	// own dates, which EventAdminDetail already carries.
	EventStart time.Time `json:"event_start"`
	EventEnd   time.Time `json:"event_end"`
	// IsVisible means this type is obtained by REGISTERING, not by
	// buying (spec 022). Shown to admins so the table can distinguish it; it is
	// deliberately NOT filtered out of admin reads — containment applies to the
	// purchase path, not to administration (FR-009).
	IsVisible bool `json:"is_visible"`
}

// EventRequest is the create/update body for an event. Both verbs take the same
// shape and validation (contracts/api.md).
//
// BannerURL is a plain URL string stored verbatim — this MVP has no upload
// endpoint and no object storage.
type EventRequest struct {
	Name        string    `json:"name"`
	Slug        string    `json:"slug"`
	Description *string   `json:"description"`
	Venue       string    `json:"venue"`
	Address     string    `json:"address"`
	StartDate   time.Time `json:"start_date"`
	EndDate     time.Time `json:"end_date"`
	BannerURL   *string   `json:"banner_url"`
	Status      string    `json:"status"`
	// Scale is the expected visitor count for the detail page's info bar
	// ("30.000+ Visitors", Figma 4-5). Optional; null clears it.
	Scale *int64 `json:"scale"`
}

// Validate checks everything decidable without the database. Slug uniqueness is
// not checked here — only the unique constraint can decide that without a race.
func (r EventRequest) Validate() error {
	if strings.TrimSpace(r.Name) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "name is required.")
	}
	if strings.TrimSpace(r.Slug) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "slug is required.")
	}
	if !slugPattern.MatchString(r.Slug) {
		return apperr.BadRequest(apperr.CodeValidation,
			"slug must be lowercase letters, digits, and single hyphens (for example \"jazz-night-2026\").")
	}
	if strings.TrimSpace(r.Venue) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "venue is required.")
	}
	if strings.TrimSpace(r.Address) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "address is required.")
	}
	if r.StartDate.IsZero() || r.EndDate.IsZero() {
		return apperr.BadRequest(apperr.CodeValidation, "start_date and end_date are required.")
	}
	if r.EndDate.Before(r.StartDate) {
		return apperr.BadRequest(apperr.CodeInvalidDateRange, "end_date must not be before start_date.")
	}

	switch r.Status {
	case StatusDraft, StatusPublished, StatusCompleted:
	default:
		return apperr.BadRequest(apperr.CodeValidation,
			fmt.Sprintf("status must be one of %s, %s, or %s.", StatusDraft, StatusPublished, StatusCompleted))
	}
	return nil
}

// TicketTypeRequest is the create/update body for a ticket type.
//
// EventID is required on create and immutable on update, where it is ignored.
// Quota is the absolute remaining quota: the server never re-subtracts past sales
// from the submitted value.
type TicketTypeRequest struct {
	EventID uuid.UUID `json:"event_id"`
	Name    string    `json:"name"`
	// Description replaces the booking card's standard non-refundable notice for
	// this ticket. Optional: blank keeps the standard wording.
	Description *string     `json:"description"`
	Price       money.Money `json:"price"`
	Quota       int32       `json:"quota"`
	SalesStart  time.Time   `json:"sales_start"`
	SalesEnd    time.Time   `json:"sales_end"`
	// EventStart is the instant admission OPENS for this ticket, not showtime:
	// validation admits no tolerance (spec 015 FR-014), so an admin who sets it
	// to showtime turns away every early arrival. Whether the window sits inside
	// the parent event's dates is checked by the service, which has the event.
	EventStart time.Time `json:"event_start"`
	EventEnd   time.Time `json:"event_end"`
	// IsVisible governs whether this type is sold or registered for (spec 022).
	//
	// A POINTER, and that is the whole point of it. This column is the NEGATION
	// of the is_registration_only it replaced, so `false` no longer means "an
	// ordinary ticket" — it means invisible, registration-only, off every guest
	// purchase surface, and free to register for (FR-001a). With a plain bool, a
	// client that omits the key sends Go's zero value and silently withdraws the
	// ticket type from sale. UpdateTicketType is an ABSOLUTE full replace, so
	// that would fire on an edit of any unrelated field — an admin fixing a typo
	// in the name would take the ticket off sale and never be told.
	//
	// Absent therefore means VISIBLE (see Visible()), which matches the column's
	// DEFAULT TRUE. Hiding must be an explicit `"is_visible": false`.
	IsVisible *bool `json:"is_visible"`
}

// Visible resolves IsVisible's tri-state to the boolean the write path needs.
//
// Absent means visible. See the field comment: under this column's polarity the
// unsafe direction is the zero value, so absence must not reach the database as
// false.
func (r TicketTypeRequest) Visible() bool {
	return r.IsVisible == nil || *r.IsVisible
}

// Validate checks the fields that do not require a database lookup. Whether
// EventID refers to a real event is checked by the service.
func (r TicketTypeRequest) Validate(requireEventID bool) error {
	if requireEventID && r.EventID == uuid.Nil {
		return apperr.BadRequest(apperr.CodeValidation, "event_id is required.")
	}
	if strings.TrimSpace(r.Name) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "name is required.")
	}
	if r.Price.Decimal().IsNegative() {
		return apperr.BadRequest(apperr.CodeValidation, "price must not be negative.")
	}
	if r.Quota < 0 {
		return apperr.BadRequest(apperr.CodeValidation, "quota must not be negative.")
	}
	if r.SalesStart.IsZero() || r.SalesEnd.IsZero() {
		return apperr.BadRequest(apperr.CodeValidation, "sales_start and sales_end are required.")
	}
	if r.SalesEnd.Before(r.SalesStart) {
		return apperr.BadRequest(apperr.CodeInvalidDateRange, "sales_end must not be before sales_start.")
	}
	if r.EventStart.IsZero() || r.EventEnd.IsZero() {
		return apperr.BadRequest(apperr.CodeValidation, "event_start and event_end are required.")
	}
	// Not before, rather than not at-or-before: equal endpoints are a legal
	// zero-length window, the same rule an event's own dates follow. Migration
	// 0014 backfilled every existing ticket type from its parent event, so a
	// stricter rule here would reject rows the migration itself created.
	if r.EventEnd.Before(r.EventStart) {
		return apperr.BadRequest(apperr.CodeInvalidDateRange, "event_end must not be before event_start.")
	}
	// Nothing relates the two windows: a ticket may stay on sale after the day it
	// admits to (spec 015 FR-003).
	return nil
}

// PackageComponentRequest is one constituent line of a package create/update
// body. QuantityPerUnit is how many of the ticket one package unit consumes.
type PackageComponentRequest struct {
	TicketTypeID    uuid.UUID `json:"ticket_type_id"`
	QuantityPerUnit int32     `json:"quantity_per_unit"`
}

// PackageRequest is the create/update body for a package.
//
// EventID is required on create and immutable on update, where it is ignored.
// Price is the package's all-in price and is deliberately NOT validated against
// the sum of its constituents. There is no quota field because a package has
// none — a request that carries any quota-like field is rejected, not ignored
// (FR-036).
type PackageRequest struct {
	EventID     uuid.UUID   `json:"event_id"`
	Name        string      `json:"name"`
	Description *string     `json:"description"`
	Price       money.Money `json:"price"`
	SalesStart  time.Time   `json:"sales_start"`
	SalesEnd    time.Time   `json:"sales_end"`
	// Replaced the ACTIVE|INACTIVE string in migration 0013 (spec 011 FR-029).
	// A package flag has two states and no master list behind it, so a boolean
	// carries everything the strings did — unlike the order status, which keeps
	// its name on the wire because those names must round-trip.
	IsActive   bool                      `json:"is_active"`
	Components []PackageComponentRequest `json:"components"`
}

// quotaLikeKeys are request keys that would smuggle inventory onto a package.
// FR-036 says reject rather than silently ignore, because ignoring a quota field
// trains a client to believe packages hold stock.
var quotaLikeKeys = map[string]bool{
	"quota": true, "stock": true, "inventory": true, "remaining": true, "capacity": true,
}

// Validate checks everything decidable without the database, and rejects any
// quota-like field that slipped through decoding.
func (r PackageRequest) Validate(requireEventID bool) error {
	if requireEventID && r.EventID == uuid.Nil {
		return apperr.BadRequest(apperr.CodeValidation, "event_id is required.")
	}
	if strings.TrimSpace(r.Name) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "name is required.")
	}
	if r.Price.Decimal().IsNegative() {
		return apperr.BadRequest(apperr.CodeValidation, "price must not be negative.")
	}
	if r.SalesStart.IsZero() || r.SalesEnd.IsZero() {
		return apperr.BadRequest(apperr.CodeValidation, "sales_start and sales_end are required.")
	}
	if r.SalesEnd.Before(r.SalesStart) {
		return apperr.BadRequest(apperr.CodeInvalidDateRange, "sales_end must not be before sales_start.")
	}
	// No validation for is_active: a bool has no invalid value. The two-value
	// switch this replaced existed only because the column was a string.
	if len(r.Components) == 0 {
		return apperr.BadRequest(apperr.CodeValidation, "components must not be empty: a bundle needs at least one constituent.")
	}

	seen := make(map[uuid.UUID]struct{}, len(r.Components))
	for i, component := range r.Components {
		if component.TicketTypeID == uuid.Nil {
			return apperr.BadRequest(apperr.CodeValidation,
				fmt.Sprintf("components[%d].ticket_type_id is required.", i))
		}
		if component.QuantityPerUnit < 1 {
			return apperr.BadRequest(apperr.CodeValidation,
				fmt.Sprintf("components[%d].quantity_per_unit must be at least 1.", i))
		}
		if _, dup := seen[component.TicketTypeID]; dup {
			return apperr.BadRequest(apperr.CodeValidation,
				fmt.Sprintf("Ticket type %s appears more than once in components; combine repeats into quantity_per_unit.", component.TicketTypeID))
		}
		seen[component.TicketTypeID] = struct{}{}
	}
	return nil
}

// PackageAdminDTO is the administrator's view of a package. It too has no quota
// field — the admin surface must never present or accept one (FR-036).
type PackageAdminDTO struct {
	ID             string                `json:"id"`
	EventID        string                `json:"event_id"`
	Name           string                `json:"name"`
	Description    *string               `json:"description"`
	Price          money.Money           `json:"price"`
	SalesStart     time.Time             `json:"sales_start"`
	SalesEnd       time.Time             `json:"sales_end"`
	IsActive       bool                  `json:"is_active"`
	Components     []PackageComponentDTO `json:"components"`
	AvailableUnits int32                 `json:"available_units"`
	// SoldByStatus mirrors the ticket-type breakdown: same buckets, same labels,
	// same grouped-not-filtered derivation (FR-005).
	SoldByStatus []SoldBucket `json:"sold_by_status"`
	CreatedAt    *time.Time   `json:"created_at"`
	UpdatedAt    *time.Time   `json:"updated_at"`
}

// PackageAvailabilityView is the diagnostic response for a single package
// (GET /admin/packages/:id/availability): why it is or is not offered.
type PackageAvailabilityView struct {
	PackageID          string                         `json:"package_id"`
	AvailableUnits     int32                          `json:"available_units"`
	Purchasable        bool                           `json:"purchasable"`
	LimitingTicketType *PackageLimitingTicket         `json:"limiting_ticket_type"`
	Components         []PackageAvailabilityComponent `json:"components"`
}

// PackageLimitingTicket names the scarcest constituent.
type PackageLimitingTicket struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	QuotaRemaining int32  `json:"quota_remaining"`
}

// PackageAvailabilityComponent shows one constituent's contribution.
type PackageAvailabilityComponent struct {
	TicketTypeID    string `json:"ticket_type_id"`
	Name            string `json:"name"`
	QuotaRemaining  int32  `json:"quota_remaining"`
	QuantityPerUnit int32  `json:"quantity_per_unit"`
	UnitsSupported  int32  `json:"units_supported"`
}

// EventOption is an event reduced to what a filter dropdown needs
// (GET /api/v1/admin/events/options).
//
// It exists because the admin event list is paginated (spec 021). The order and
// attendee lists filter by event, and a dropdown fed from one page of that list
// would silently offer only the first twenty events — a filter that cannot name
// what an operator is looking for, with no error to notice. Two columns keep
// this read cheap enough to stay unpaginated.
type EventOption struct {
	ID   uuid.UUID `json:"id"`
	Name string    `json:"name"`
}

// PrefixRequest is the Prefix tab's body (spec 027 FR-230, spec 028 FR-037).
type PrefixRequest struct {
	UsernamePrefix string `json:"username_prefix"`
}

// Validate mirrors the column's CHECK rather than inventing a second rule.
//
// The database refuses anything outside `^[A-Za-z0-9_-]{1,20}$`, and without
// that constraint an organiser could set a prefix containing a space or a quote
// and every visitor at the event would carry it in their handle. This check
// exists to answer with a FIELD MESSAGE instead of a constraint violation — it
// is not the guarantee, and must not drift from the one that is.
func (r PrefixRequest) Validate() error {
	trimmed := strings.TrimSpace(r.UsernamePrefix)
	if !usernamePrefixPattern.MatchString(trimmed) {
		return apperr.BadRequest(apperr.CodeValidation,
			"Some fields are missing or invalid.").WithData(map[string]string{
			"username_prefix": "Use 1–20 letters, digits, hyphens or underscores.",
		})
	}
	return nil
}

var usernamePrefixPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,20}$`)

// PrefixView is what the Prefix tab renders and what a save answers with.
type PrefixView struct {
	UsernamePrefix string `json:"username_prefix"`
	// How many DEFAULT handles the change re-stamped (spec 029 FR-037). Zero
	// when the prefix did not actually move, or when the event has no visitor
	// still on an automatic name.
	Reissued int64 `json:"reissued"`
}

// EventTableStats is the uncached read behind the Super Admin's event table
// (spec 027 FR-232, FR-233).
//
// ONE ROUTE FOR BOTH, because both are the same kind of thing: numbers that
// move under the cached event list and must not be folded into it. Remaining
// quota moves on every booking; the status counts move whenever an event is
// published or completed. Putting either in `ListEvents`' payload would attach
// Principle VII's invalidation duty to a cache that exists because events
// rarely change.
type EventTableStats struct {
	// RemainingQuota is keyed by event id. An event ABSENT from the map has no
	// ticket types — a different state from a quota of zero, and the console
	// renders it differently.
	RemainingQuota map[string]int64 `json:"remaining_quota"`
	// StatusCounts is keyed by the STORED status: DRAFT, PUBLISHED, COMPLETED.
	// Nothing derives a status from a date.
	StatusCounts map[string]int64 `json:"status_counts"`
}
