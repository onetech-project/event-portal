// Package testsupport provides the shared Postgres fixture for repository-level
// tests. Tests that need a database call RequirePool, which skips the test when
// TEST_DATABASE_URL is unset so the unit suite still runs on a bare checkout.
package testsupport

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// Pool aliases the pgx pool so test helper signatures stay short.
type Pool = pgxpool.Pool

// DiscardLogger returns a logger that swallows output, keeping test runs readable.
func DiscardLogger() *logger.Logger {
	return logger.NewWithWriter(io.Discard, logger.LevelError)
}

// RequirePool returns a pool against the test database, truncating every table
// first so each test starts from a known-empty schema.
func RequirePool(t *testing.T) *pgxpool.Pool {
	t.Helper()

	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL is not set; skipping database-backed test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	pool, err := db.NewPool(ctx, dsn)
	require.NoError(t, err)
	t.Cleanup(pool.Close)

	Truncate(t, pool)
	return pool
}

// Truncate empties every table. CASCADE handles the FK graph in one statement.
//
// Master data seeded by migrations is deliberately NOT listed: `genders`,
// `order_statuses`, and — from spec 024, migration 0018 — `master_social_media`.
// Truncating the last of these would delete the nine seeded platforms, and every
// test touching an event's social links would fail as though the feature were
// broken rather than as though the fixture were.
//
// `event_social_media` IS truncated: it is application data. It is listed
// explicitly rather than left to CASCADE from `events`, so a future FK change
// cannot silently start leaking rows between tests.
//
// Spec 027 adds two more seeded master tables to that same exemption — `roles`
// and `permissions`, with `role_permissions` between them. Truncating any of
// the three would empty the permission tree, and since the authorization
// middleware FAILS CLOSED, every authenticated test in the suite would then
// fail as though the feature were broken rather than as though the fixture
// were. That is the identical trap `master_social_media` records above.
//
// `master_upload_type` joins the exemption for the same reason, and it is the
// easiest of them to get wrong: `uploads` IS truncated (application data) and
// sits right beside it in the statement below. Emptying the type table would
// break every upload with a foreign-key violation on `type_id`, which reads as
// the feature being broken rather than the fixture.
//
// `master_ticket_status` (spec 027, migration 000026) is exempt for exactly
// the same reason, and it is now the easiest one to get wrong: `tickets` IS
// truncated and every row carries a `status_id` foreign key into it. Emptying
// it would refuse every ticket insert, and `RESTART IDENTITY` would reset the
// seeded ids the admission gate resolves USED by.
//
// `visitor_point_ledger` refuses UPDATE and DELETE by trigger. TRUNCATE fires
// no row-level trigger, so it is emptied here like anything else — worth
// stating, because "append-only" and "listed in a TRUNCATE" look contradictory
// until you know that.
func Truncate(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	_, err := pool.Exec(context.Background(),
		`TRUNCATE tickets, payments, attendees, order_fees, order_items, orders, package_tickets, packages, ticket_types, event_social_media, uploads, booth_ticket_awards, visitor_point_ledger, visitor_point_balances, tenant_transactions, event_point_settings, sessions, user_roles, users, tenants, booths, events, fees CASCADE`)
	require.NoError(t, err)
}

// Event describes a seeded event row.
type Event struct {
	ID     uuid.UUID
	Name   string
	Slug   string
	Status string
}

// SeedEvent inserts an event and returns it. Dates default to a window around now.
func SeedEvent(t *testing.T, pool *pgxpool.Pool, slug, status string) Event {
	t.Helper()

	var id uuid.UUID
	name := "Event " + slug
	err := pool.QueryRow(context.Background(), `
		INSERT INTO events (name, slug, description, venue, address, start_date, end_date, banner_url, status)
		VALUES ($1, $2, 'A test event', 'Test Venue', 'Test Address', now() + interval '30 days',
		        now() + interval '31 days', 'https://cdn.example.com/banner.png', $3)
		RETURNING id`, name, slug, status).Scan(&id)
	require.NoError(t, err)

	return Event{ID: id, Name: name, Slug: slug, Status: status}
}

// TicketType describes a seeded ticket_types row.
type TicketType struct {
	ID      uuid.UUID
	EventID uuid.UUID
	Name    string
	Price   decimal.Decimal
	Quota   int32
}

// SeedTicketType inserts a ticket type whose sales window is currently open. Its
// event (admission) window matches SeedEvent's +30d/+31d, so containment holds.
func SeedTicketType(t *testing.T, pool *pgxpool.Pool, eventID uuid.UUID, name string, price string, quota int32) TicketType {
	t.Helper()

	amount, err := decimal.NewFromString(price)
	require.NoError(t, err)

	var id uuid.UUID
	err = pool.QueryRow(context.Background(), `
		INSERT INTO ticket_types (event_id, name, price, quota, sales_start, sales_end, event_start, event_end)
		VALUES ($1, $2, $3, $4, now() - interval '1 day', now() + interval '29 days',
		        now() + interval '30 days', now() + interval '31 days')
		RETURNING id`, eventID, name, amount, quota).Scan(&id)
	require.NoError(t, err)

	return TicketType{ID: id, EventID: eventID, Name: name, Price: amount, Quota: quota}
}

// SeedRegistrationTicketType inserts a REGISTRATION-ONLY ticket type (spec 022):
// obtained by registering, never by buying. Priced at zero by convention — the
// column is deliberately independent of price (FR-003), so the price here is a
// realistic default rather than something the flag implies.
func SeedRegistrationTicketType(t *testing.T, pool *pgxpool.Pool, eventID uuid.UUID, name string, quota int32) TicketType {
	t.Helper()

	var id uuid.UUID
	err := pool.QueryRow(context.Background(), `
		INSERT INTO ticket_types (event_id, name, price, quota, sales_start, sales_end,
		                          event_start, event_end, is_visible)
		VALUES ($1, $2, 0, $3, now() - interval '1 day', now() + interval '29 days',
		        now() + interval '30 days', now() + interval '31 days', FALSE)
		RETURNING id`, eventID, name, quota).Scan(&id)
	require.NoError(t, err)

	return TicketType{ID: id, EventID: eventID, Name: name, Price: decimal.Zero, Quota: quota}
}

// SeedTicketTypeWindow inserts a ticket type with an explicit sales window, used to
// exercise the not-yet-open and already-closed cases.
func SeedTicketTypeWindow(t *testing.T, pool *pgxpool.Pool, eventID uuid.UUID, name string, quota int32, start, end time.Time) TicketType {
	t.Helper()

	var id uuid.UUID
	price := decimal.NewFromInt(100000)
	err := pool.QueryRow(context.Background(), `
		INSERT INTO ticket_types (event_id, name, price, quota, sales_start, sales_end, event_start, event_end)
		VALUES ($1, $2, $3, $4, $5, $6, now() + interval '30 days', now() + interval '31 days')
		RETURNING id`, eventID, name, price, quota, start, end).Scan(&id)
	require.NoError(t, err)

	return TicketType{ID: id, EventID: eventID, Name: name, Price: price, Quota: quota}
}

// Order describes a seeded orders row.
type Order struct {
	ID          uuid.UUID
	OrderNumber string
	BuyerEmail  string
	Status      string
}

// SeedOrder inserts an order in the given status.
func SeedOrder(t *testing.T, pool *pgxpool.Pool, orderNumber, status string) Order {
	t.Helper()

	var id uuid.UUID
	email := "buyer@example.com"
	err := pool.QueryRow(context.Background(), `
		INSERT INTO orders (order_number, buyer_name, buyer_email, buyer_phone, total_amount, status_id)
		VALUES ($1, 'Test Buyer', $2, '+628123456789', 250000,
		        (SELECT id FROM order_statuses WHERE name = $3))
		RETURNING id`, orderNumber, email, status).Scan(&id)
	require.NoError(t, err)

	return Order{ID: id, OrderNumber: orderNumber, BuyerEmail: email, Status: status}
}

// SeedOrderItem inserts an order_items row linking an order to a ticket type.
func SeedOrderItem(t *testing.T, pool *pgxpool.Pool, orderID, ticketTypeID uuid.UUID, quantity int32) {
	t.Helper()
	_, err := pool.Exec(context.Background(), `
		INSERT INTO order_items (order_id, ticket_type_id, quantity, price)
		VALUES ($1, $2, $3, 100000)`, orderID, ticketTypeID, quantity)
	require.NoError(t, err)
}

// SeedAttendee inserts an attendee row and returns its id.
func SeedAttendee(t *testing.T, pool *pgxpool.Pool, orderID, ticketTypeID uuid.UUID, name, email string) uuid.UUID {
	t.Helper()

	var id uuid.UUID
	err := pool.QueryRow(context.Background(), `
		INSERT INTO attendees (order_id, ticket_type_id, name, email, username)
		VALUES ($1, $2, $3, $4, $5) RETURNING id`,
		orderID, ticketTypeID, name, email, seededHandle(pool, ticketTypeID, email)).Scan(&id)
	require.NoError(t, err)
	return id
}

// seededHandle reproduces what the real write path stamps: the event's prefix
// and eight digits, reusing the handle this address already holds at this event.
//
// A fixture that left `username` NULL was seeding a row the application cannot
// produce — CreateAttendeeSlot always stamps one and checkout reconciles it
// (spec 027 FR-169) — and tests over that row were asserting against a state
// that only exists in tests.
func seededHandle(pool *pgxpool.Pool, ticketTypeID uuid.UUID, email string) string {
	var handle string
	err := pool.QueryRow(context.Background(), `
		SELECT COALESCE(
		    (SELECT peer.username
		       FROM attendees peer
		       JOIN ticket_types peer_tt ON peer_tt.id = peer.ticket_type_id
		      WHERE btrim($2) <> ''
		        AND lower(peer.email) = lower(btrim($2))
		        AND peer_tt.event_id = (SELECT event_id FROM ticket_types WHERE id = $1)
		        AND peer.username IS NOT NULL
		      LIMIT 1),
		    COALESCE((SELECT e.username_prefix
		                FROM ticket_types tt
		                JOIN events e ON e.id = tt.event_id
		               WHERE tt.id = $1), 'user')
		    || '_' || lpad((floor(random() * 100000000))::bigint::text, 8, '0'))`,
		ticketTypeID, email).Scan(&handle)
	if err != nil {
		return "user_00000000"
	}
	return handle
}

// SeedTicket inserts a ticket row in the given status.
// SeedTicket inserts one ticket at the named status.
//
// The status is still a NAME here even though the column is now a lookup id
// (migration 000026): a fixture that had to know `2` means USED would be a
// second place the seeded ids are a contract, and the subquery costs nothing in
// a test.
func SeedTicket(t *testing.T, pool *pgxpool.Pool, code string, orderID, attendeeID uuid.UUID, status string) uuid.UUID {
	t.Helper()

	var id uuid.UUID
	err := pool.QueryRow(context.Background(), `
		INSERT INTO tickets (ticket_code, order_id, attendee_id, status_id)
		VALUES ($1, $2, $3,
		        (SELECT id FROM master_ticket_status WHERE name = $4))
		RETURNING id`, code, orderID, attendeeID, status).Scan(&id)
	require.NoError(t, err)
	return id
}

// SeedAdmin inserts a Super Admin with the given bcrypt hash.
//
// The `admins` table this used to write to was dropped by migration 000019.
// The account it described is now a `users` row holding role 5, and BOTH rows
// are required: a user with no active assignment resolves to no actor, so
// seeding only the first would produce an account that signs in and is then
// refused by every route.
//
// display_name is derived the way the migration derived it, so a seeded account
// and a migrated one are the same shape.
func SeedAdmin(t *testing.T, pool *pgxpool.Pool, email, passwordHash string) uuid.UUID {
	t.Helper()

	// The local part is taken in Go rather than by split_part() in SQL: reusing
	// $1 in two places let Postgres deduce two different types for it and refuse
	// the statement outright ("inconsistent types deduced for parameter $1").
	displayName, _, _ := strings.Cut(email, "@")

	// Spec 027 FR-007 (2026-09-08): EVERY role signs in by username, Super Admin
	// included, and `users.username` is NOT NULL since migration 000033. The
	// username is derived from the email local part exactly as that migration
	// derives one for the accounts predating the change (FR-012), so a seeded
	// account and a migrated one remain the same shape — which is the whole
	// point of this helper.
	//
	var id uuid.UUID
	err := pool.QueryRow(context.Background(), `
		INSERT INTO users (username, email, display_name, password_hash)
		VALUES ($4, $1, $2, $3) RETURNING id`,
		email, displayName, passwordHash, UsernameFor(email)).Scan(&id)
	require.NoError(t, err)

	_, err = pool.Exec(context.Background(), `
		INSERT INTO user_roles (user_id, role_id, scope_kind) VALUES ($1, 5, 'GLOBAL')`, id)
	require.NoError(t, err)
	return id
}

// UsernameFor derives a username from an email local part, matching migration
// 000033's backfill rule (spec 027 FR-012).
//
// DETERMINISTIC on purpose: a test that seeds `boss@example.com` signs in as
// `boss`, so the credential is predictable from the fixture rather than
// returned out of band. Two seeded addresses sharing a local part would collide
// on `users_username_key`, which is a fixture bug and should fail loudly.
func UsernameFor(email string) string {
	local, _, _ := strings.Cut(email, "@")

	var b strings.Builder
	for _, r := range strings.ToLower(local) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '.', r == '_', r == '-':
			b.WriteRune(r)
		}
	}
	name := b.String()
	if name == "" {
		name = "admin"
	}
	if len(name) > 90 {
		name = name[:90]
	}
	return name
}

// QuotaOf reads a ticket type's current remaining quota.
func QuotaOf(t *testing.T, pool *pgxpool.Pool, ticketTypeID uuid.UUID) int32 {
	t.Helper()

	var quota int32
	err := pool.QueryRow(context.Background(),
		`SELECT quota FROM ticket_types WHERE id = $1`, ticketTypeID).Scan(&quota)
	require.NoError(t, err)
	return quota
}

// OrderStatusOf reads an order's current status.
func OrderStatusOf(t *testing.T, pool *pgxpool.Pool, orderID uuid.UUID) string {
	t.Helper()

	var status string
	err := pool.QueryRow(context.Background(),
		`SELECT os.name FROM orders o
		 JOIN order_statuses os ON os.id = o.status_id
		 WHERE o.id = $1`, orderID).Scan(&status)
	require.NoError(t, err)
	return status
}

// Package describes a seeded packages row.
type Package struct {
	ID       uuid.UUID
	EventID  uuid.UUID
	Name     string
	Price    decimal.Decimal
	IsActive bool
}

// SeedPackage inserts a package with an open sales window and returns it.
func SeedPackage(t *testing.T, pool *pgxpool.Pool, eventID uuid.UUID, name string, price string, isActive bool) Package {
	t.Helper()

	amount, err := decimal.NewFromString(price)
	require.NoError(t, err)

	var id uuid.UUID
	err = pool.QueryRow(context.Background(), `
		INSERT INTO packages (event_id, name, price, sales_start, sales_end, is_active)
		VALUES ($1, $2, $3, now() - interval '1 day', now() + interval '29 days', $4)
		RETURNING id`, eventID, name, amount, isActive).Scan(&id)
	require.NoError(t, err)

	return Package{ID: id, EventID: eventID, Name: name, Price: amount, IsActive: isActive}
}

// SeedPackageTicket inserts a package_tickets junction row linking a package to
// a ticket type with the given quantity per unit.
func SeedPackageTicket(t *testing.T, pool *pgxpool.Pool, packageID, ticketTypeID, eventID uuid.UUID, quantityPerUnit int32) {
	t.Helper()
	_, err := pool.Exec(context.Background(), `
		INSERT INTO package_tickets (package_id, ticket_type_id, event_id, quantity)
		VALUES ($1, $2, $3, $4)`, packageID, ticketTypeID, eventID, quantityPerUnit)
	require.NoError(t, err)
}

// SeedOrderItemPackage inserts an order_items row for a package line.
func SeedOrderItemPackage(t *testing.T, pool *pgxpool.Pool, orderID, packageID uuid.UUID, quantity int32, price decimal.Decimal) {
	t.Helper()
	_, err := pool.Exec(context.Background(), `
		INSERT INTO order_items (order_id, package_id, quantity, price)
		VALUES ($1, $2, $3, $4)`, orderID, packageID, quantity, price)
	require.NoError(t, err)
}

// SeedAttendeeWithPackage inserts an attendee with a package origin and returns
// its id.
func SeedAttendeeWithPackage(t *testing.T, pool *pgxpool.Pool, orderID, ticketTypeID uuid.UUID, packageID uuid.NullUUID, name, email string) uuid.UUID {
	t.Helper()

	var id uuid.UUID
	err := pool.QueryRow(context.Background(), `
		INSERT INTO attendees (order_id, ticket_type_id, package_id, name, email, username)
		VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
		orderID, ticketTypeID, packageID, name, email,
		seededHandle(pool, ticketTypeID, email)).Scan(&id)
	require.NoError(t, err)
	return id
}

// PackageAvailableUnits reads a package's derived available units using the
// same query the public API uses, for integration test assertions.
func PackageAvailableUnits(t *testing.T, pool *pgxpool.Pool, packageID uuid.UUID) int32 {
	t.Helper()

	var units int32
	err := pool.QueryRow(context.Background(), `
		SELECT COALESCE(MIN(tt.quota / pt.quantity), 0)::int
		FROM package_tickets pt
		JOIN ticket_types tt ON tt.id = pt.ticket_type_id
		WHERE pt.package_id = $1`, packageID).Scan(&units)
	require.NoError(t, err)
	return units
}

// UnwrapData asserts a response rides the {code, message, data} envelope
// (specs/008) and returns the raw data payload for the caller to decode into
// its typed DTO. Success responses always carry code 200000.
func UnwrapData(t *testing.T, body []byte) json.RawMessage {
	t.Helper()
	var envelope struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	require.NoError(t, json.Unmarshal(body, &envelope))
	require.Equal(t, 200000, envelope.Code, "success envelope code")
	return envelope.Data
}

// SeedEventTerms authors a Terms & Conditions document for an event (spec 008)
// and returns its id. Booking is refused for events without one.
func SeedEventTerms(t *testing.T, pool *pgxpool.Pool, eventID uuid.UUID, content string) uuid.UUID {
	t.Helper()

	var id uuid.UUID
	err := pool.QueryRow(context.Background(), `
		INSERT INTO event_terms (event_id, content) VALUES ($1, $2)
		ON CONFLICT (event_id) DO UPDATE SET content = EXCLUDED.content, updated_at = now()
		RETURNING id`, eventID, content).Scan(&id)
	require.NoError(t, err)
	return id
}

// SeedFee inserts one active fee master row (value is a decimal string, e.g.
// "11.00" for an 11% PERCENT fee or "1200.00" for a FIXED amount).
func SeedFee(t *testing.T, pool *pgxpool.Pool, name, feeType, value string, position int) {
	t.Helper()

	_, err := pool.Exec(context.Background(),
		`INSERT INTO fees (name, fee_type, value, position) VALUES ($1, $2, $3::numeric, $4)`,
		name, feeType, value, position)
	require.NoError(t, err)
}

// SeedEventFee inserts a fee scoped to ONE event (spec 027 FR-228).
//
// SeedFee above leaves `event_id` NULL and therefore seeds a GLOBAL fee — one
// applied to every booking on every event. The two are not interchangeable, and
// a test that means "this event charges X" must use this one or it will pass
// for the wrong reason: a global row satisfies a single-event assertion while
// also charging every other event in the fixture.
func SeedEventFee(t *testing.T, pool *pgxpool.Pool, eventID uuid.UUID, name, feeType, value string, position int) {
	t.Helper()

	_, err := pool.Exec(context.Background(),
		`INSERT INTO fees (name, fee_type, value, position, event_id) VALUES ($1, $2, $3::numeric, $4, $5)`,
		name, feeType, value, position, eventID)
	require.NoError(t, err)
}

// SeedStaffUser inserts a username-identified staff account with an active role
// assignment, and returns its id.
//
// Both rows again, for the reason SeedAdmin gives: a user with no active
// assignment resolves to no actor, so an account seeded without one signs in
// and is then refused by every route it tries.
//
// eventID is required for every role except Super Admin, whose scope is GLOBAL
// and who has no event to be bound to — the CHECK on user_roles enforces that,
// so passing the wrong combination fails here rather than at first use.
func SeedStaffUser(t *testing.T, pool *pgxpool.Pool, username, passwordHash string, roleID int16, scopeKind string, eventID *uuid.UUID) uuid.UUID {
	t.Helper()

	var id uuid.UUID
	err := pool.QueryRow(context.Background(), `
		INSERT INTO users (username, display_name, password_hash)
		VALUES ($1, $1, $2) RETURNING id`,
		username, passwordHash).Scan(&id)
	require.NoError(t, err)

	_, err = pool.Exec(context.Background(), `
		INSERT INTO user_roles (user_id, role_id, scope_kind, event_id) VALUES ($1, $2, $3, $4)`,
		id, roleID, scopeKind, eventID)
	require.NoError(t, err)
	return id
}

// DeactivateUser clears a user's active flag, for tests about what that refuses.
func DeactivateUser(t *testing.T, pool *pgxpool.Pool, id uuid.UUID) {
	t.Helper()
	_, err := pool.Exec(context.Background(), `UPDATE users SET is_active = FALSE WHERE id = $1`, id)
	require.NoError(t, err)
}
