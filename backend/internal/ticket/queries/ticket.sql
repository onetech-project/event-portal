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
       -- Spec 027 FR-143: when it was consumed. There is no `used_at` column --
       -- SCHEMA.md is locked on the tickets table -- and MarkTicketUsed sets
       -- updated_at, so for a USED ticket this IS the moment of admission. It
       -- means nothing for an ACTIVE one, and the caller only reads it when the
       -- status says USED.
       t.updated_at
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

-- name: MarkTicketUsed :execrows
-- Single guarded UPDATE: two near-simultaneous calls cannot both succeed.
-- updated_at records when the ticket was consumed — SCHEMA.md is LOCKED and the
-- tickets table has no used_at column.
UPDATE tickets
SET status_id = (SELECT id FROM master_ticket_status WHERE name = 'USED'),
    updated_at = now()
WHERE ticket_code = $1
  AND status_id = (SELECT id FROM master_ticket_status WHERE name = 'ACTIVE');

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
