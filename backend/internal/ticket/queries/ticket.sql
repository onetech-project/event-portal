-- name: CreateTicket :one
-- qr_code_url is deliberately left NULL: this MVP has no object storage and QR
-- images are rendered on demand from ticket_code (spec FR-022).
--
-- `status_id` resolved BY NAME rather than written as the literal 1 (spec 027,
-- migration 000026). The seeded ids are a schema contract, but a name in the
-- SQL says what a reader needs to know without consulting the migration.
INSERT INTO tickets (ticket_code, order_id, attendee_id, status_id)
VALUES ($1, $2, $3, (SELECT id FROM master_ticket_status WHERE name = 'ACTIVE'))
RETURNING id, ticket_code, order_id, attendee_id,
          (SELECT name FROM master_ticket_status s WHERE s.id = tickets.status_id) AS status,
          created_at;

-- name: GetTicketDetailByCode :one
-- Exact match on the already-canonical stored code so idx_tickets_ticket_code is
-- used; never UPPER(ticket_code) = ..., which would force a sequential scan.
SELECT t.ticket_code, ms.name AS status, a.name AS attendee_name,
       tt.name AS ticket_type_name, e.name AS event_name,
       -- The ticket type's admission window (spec 015): the gate checks the
       -- moment of validation against it. The join already existed, so this is
       -- a projection change, not a new hop.
       tt.event_start, tt.event_end,
       -- Spec 027 FR-142: WHICH event this ticket belongs to, so a gate keeper
       -- can be refused a ticket from another one. The join already existed.
       e.id AS event_id,
       -- Spec 027 FR-143: when it was consumed.
       --
       -- `validated_at` since migration 000051 (FR-263), NOT `updated_at`. The
       -- two were interchangeable only while admission was the sole write
       -- touching an attendee's ticket; any later write moves `updated_at`
       -- without admitting anybody, so reading it would name the wrong moment.
       --
       -- NULL for an ACTIVE ticket, and ALSO NULL for a ticket admitted before
       -- 000051 -- the migration backfills nothing, because `updated_at` on a
       -- revoked ticket holds the revocation rather than the admission. The
       -- caller reads this only when the status says USED and must still cope
       -- with NULL there.
       t.validated_at
FROM tickets t
JOIN master_ticket_status ms ON ms.id = t.status_id
JOIN attendees a ON a.id = t.attendee_id
JOIN ticket_types tt ON tt.id = a.ticket_type_id
JOIN events e ON e.id = tt.event_id
WHERE t.ticket_code = $1;

-- name: GetTicketStatusByCode :one
SELECT ms.name AS status
FROM tickets t
JOIN master_ticket_status ms ON ms.id = t.status_id
WHERE t.ticket_code = $1;

-- name: MarkTicketUsed :one
-- Single guarded UPDATE: two near-simultaneous calls cannot both succeed.
--
-- `validated_at` and `validated_by` record WHEN the holder was admitted and by
-- WHOM (spec 027 FR-263, FR-268, migration 000051).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THIS GUARD IS THE ONLY THING MAKING THOSE TWO COLUMNS WRITE-ONCE.
--
-- The `status_id = ACTIVE` predicate means a second scan matches no row, so it
-- cannot restamp them. There is no constraint saying so. A future path that
-- reaches USED by any other statement would silently re-date an admission and
-- nothing would refuse it.
--
-- `updated_at` still moves, and is no longer the admission time. It was, and the
-- two were interchangeable only while admission was the sole write touching an
-- attendee's ticket. The DTO's UsedAt reads `validated_at` now; a later write
-- moves `updated_at` without admitting anybody.
--
-- (This comment previously read "SCHEMA.md is LOCKED and the tickets table has
-- no used_at column." Both halves expired with migration 000051.)
-- ─────────────────────────────────────────────────────────────────────────────
UPDATE tickets
SET status_id = (SELECT id FROM master_ticket_status WHERE name = 'USED'),
    validated_at = now(),
    validated_by = sqlc.narg(validated_by)::uuid,
    updated_at = now()
WHERE ticket_code = sqlc.arg(ticket_code)
  AND status_id = (SELECT id FROM master_ticket_status WHERE name = 'ACTIVE')
-- The stored moment comes back with the row (spec 029 research R26): the
-- leaderboard orders zero-point participants by it, and a cached ranking told a
-- Go clock reading instead would disagree with one rebuilt from this column. No
-- row means the guard matched nothing, which is the "not applied" answer the
-- row count used to give.
RETURNING validated_at;

-- name: ListTicketsByOrderID :many
SELECT t.id, t.ticket_code, t.attendee_id, ms.name AS status
FROM tickets t
JOIN master_ticket_status ms ON ms.id = t.status_id
WHERE t.order_id = $1
ORDER BY t.created_at ASC, t.ticket_code ASC;

-- name: ListTicketDetailsByOrderID :many
-- Everything the ticket PDF prints, for the initial delivery and every resend.
-- attendee_email is the per-holder delivery address (spec 011): notification
-- groups an order's tickets by it and sends each holder their own PDF.
SELECT t.ticket_code, ms.name AS status, a.name AS attendee_name, a.email AS attendee_email,
       tt.name AS ticket_type_name, e.name AS event_name,
       -- The venue is still the event's; the DATE is the ticket type's own
       -- admission window (spec 015 FR-011). A Day 2 pass must not print Day 1.
       e.venue, tt.event_start, tt.event_end
FROM tickets t
JOIN master_ticket_status ms ON ms.id = t.status_id
JOIN attendees a ON a.id = t.attendee_id
JOIN ticket_types tt ON tt.id = a.ticket_type_id
JOIN events e ON e.id = tt.event_id
WHERE t.order_id = $1
ORDER BY t.created_at ASC, t.ticket_code ASC;

-- name: CountTicketsByOrderID :one
SELECT COUNT(*)::bigint AS total FROM tickets WHERE order_id = $1;

-- name: GetTicketHolderByID :one
-- The same identity, addressed by id rather than by code.
--
-- The booth award takes a `ticket_id` (contracts/http-api.md), because the scan
-- that precedes it already returned one and re-sending the code would let the
-- two steps disagree about which ticket is being awarded. Deliberately a SECOND
-- statement rather than one query with two optional predicates: an `id = $1 OR
-- code = $2` shape cannot use either index cleanly, and the two call sites have
-- nothing else in common.
SELECT t.id, t.ticket_code, ms.name AS status,
       tt.event_id,
       a.name AS attendee_name,
       a.email AS attendee_email
FROM tickets t
JOIN master_ticket_status ms ON ms.id = t.status_id
JOIN attendees a ON a.id = t.attendee_id
JOIN ticket_types tt ON tt.id = a.ticket_type_id
WHERE t.id = $1;

-- name: GetTicketHolderByCode :one
-- The identity behind a scanned code: which ticket, which event, and whose
-- address the points belong to.
--
-- Exact match on the already-canonical stored code, for the same reason
-- GetTicketDetailByCode uses one — UPPER(ticket_code) = ... would force a
-- sequential scan past idx_tickets_ticket_code.
--
-- attendees.email is NULLABLE and blank holder addresses are an exercised path,
-- so the caller must be prepared for an empty address rather than assuming one.
SELECT t.id, t.ticket_code, ms.name AS status,
       tt.event_id,
       a.name AS attendee_name,
       a.email AS attendee_email
FROM tickets t
JOIN master_ticket_status ms ON ms.id = t.status_id
JOIN attendees a ON a.id = t.attendee_id
JOIN ticket_types tt ON tt.id = a.ticket_type_id
WHERE t.ticket_code = $1;

-- name: EmailHoldsTicketAtEvent :one
-- Whether an address holds a ticket at one event.
--
-- Asked by the `points` domain through an injected interface (Principle II), to
-- refuse an admin adjustment for someone who never attended: a balance exists
-- only for a ticket holder, so adjusting an unknown address would invent a
-- competitor for the leaderboard (spec 027 FR-114).
--
-- Compared case-insensitively against the canonical form, because that is what
-- the ledger keys on: "Ada@Example.com" and "ada@example.com" are one visitor,
-- and a case-sensitive check here would refuse an adjustment for a balance that
-- demonstrably exists.
SELECT EXISTS (
    SELECT 1
    FROM tickets t
    JOIN attendees a ON a.id = t.attendee_id
    JOIN ticket_types tt ON tt.id = a.ticket_type_id
    WHERE tt.event_id = $1 AND lower(trim(a.email)) = $2
)::boolean AS holds_ticket;

-- name: EmailHoldsLiveTicketAt :one
-- Whether an address holds a LIVE ticket at an event: ACTIVE (1) or USED (2).
--
-- Asked by the visitor surface (spec 029 research R5) before it accepts an
-- email as a visitor, and again inside every visitor write. It differs from
-- EmailHoldsTicketAtEvent above in exactly one respect, and deliberately: a
-- REVOKED ticket does not count. An admin adjusting the balance of someone whose
-- ticket was withdrawn is still correcting a real person; a visitor asserting an
-- identity on a withdrawn ticket is not someone the event admits.
SELECT EXISTS (
    SELECT 1
    FROM tickets t
    JOIN attendees a ON a.id = t.attendee_id
    JOIN ticket_types tt ON tt.id = a.ticket_type_id
    WHERE tt.event_id = @event_id AND lower(trim(a.email)) = @email::text
      AND t.status_id IN (1, 2)
)::boolean AS holds_live_ticket;

-- name: EmailAdmittedAt :one
-- Whether ANY ticket this address holds at the event has been admitted (USED).
--
-- Per address, not per ticket: a story submission belongs to the email, so
-- "any of their tickets was scanned in" is the admission rule it follows
-- (spec 029 FR-047, spec 028 FR-170).
SELECT EXISTS (
    SELECT 1
    FROM tickets t
    JOIN attendees a ON a.id = t.attendee_id
    JOIN ticket_types tt ON tt.id = a.ticket_type_id
    WHERE tt.event_id = @event_id AND lower(trim(a.email)) = @email::text
      AND t.status_id = 2
)::boolean AS admitted;
