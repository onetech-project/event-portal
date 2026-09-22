-- Checkout writes (TX1) ----------------------------------------------------

-- name: CreateOrderItem :one
-- Exactly one of ticket_type_id / package_id is set (order_items_line_kind_chk). A
-- package line is stored ONCE at the package's own price rather than expanded into
-- per-constituent rows, so total_amount stays exactly SUM(quantity * price).
INSERT INTO order_items (order_id, ticket_type_id, package_id, quantity, price)
VALUES ($1, $2, $3, $4, $5)
RETURNING id, order_id, ticket_type_id, package_id, quantity, price;

-- name: OrderNumberExists :one
SELECT EXISTS (SELECT 1 FROM orders WHERE order_number = $1) AS taken;

-- Payment lifecycle --------------------------------------------------------

-- Stamps everything the guest's payment page needs: the provider's QR-image URL
-- (audit/fallback), the raw QRIS payload the image is rendered from, and the
-- deadline the countdown and the expiry sweeper both read.
-- name: UpdatePaymentDetails :execrows
UPDATE orders
SET payment_url = $2,
    payment_provider = $3,
    payment_qr_string = $4,
    payment_expires_at = $5,
    updated_at = now()
WHERE id = $1;

-- name: UpdateOrderStatusIfPending :execrows
-- Guarded on PENDING so a replayed webhook notification cannot apply the same
-- transition (and its quota restoration) twice.
--
-- Migration 0013 moved the column to a reference, but the caller still passes a
-- NAME: the resolution happens here, in the statement, which is what keeps every
-- Go status comparison in the codebase unchanged (spec 011 FR-026, research
-- R19). Still one atomic statement, so the idempotency guard is unweakened.
UPDATE orders
SET status_id = (SELECT ost.id FROM order_statuses ost WHERE ost.name = sqlc.arg(status)),
    updated_at = now()
WHERE orders.id = $1
  AND status_id = (SELECT ost.id FROM order_statuses ost WHERE ost.name = 'PENDING');

-- name: SetEmailSent :execrows
UPDATE orders SET email_sent = TRUE, updated_at = now() WHERE id = $1;

-- Reads --------------------------------------------------------------------

-- The trailing two columns are listed in migration order (0002 appended them
-- after updated_at), which is what lets sqlc reuse the single Order struct
-- instead of emitting a near-identical row type per query.
-- Every order read joins the status master list and aliases the NAME back to
-- `status`, so the generated Order struct still carries `Status string` holding
-- PENDING/PAID/CANCELLED/EXPIRED. That is the whole reason migration 0013 costs
-- no Go changes (research R19) — keep the alias if you touch these.
-- name: GetOrderByID :one
--
-- `is_registration` is DERIVED, not stored (spec 022, decision reversed
-- 2026-08-20). An order is a registration when it carries a line for a
-- registration-only ticket type — containment guarantees such a type can never be
-- bought or bundled, so one such line can only have come from the registration
-- path.
--
-- The JOIN reaches into the event domain's table. Principle II permits that on a
-- READ; the registration WRITE still reaches quota only through EventProvider.
--
-- KNOWN AND ACCEPTED CONSEQUENCE: this value is not stable over time. An admin who
-- makes an invitation ticket type purchasable again retroactively reclassifies
-- every order that used it, and a resend of an old registration would then render
-- a receipt for an order that never had a payment. That was raised and the
-- derivation was chosen deliberately over a stored marker.
SELECT o.id, o.order_number, o.buyer_name, o.buyer_email, o.buyer_phone, o.total_amount,
       os.name AS status,
       o.payment_provider, o.payment_url, o.email_sent, o.created_at, o.updated_at,
       o.payment_qr_string, o.payment_expires_at, o.terms_agreed_at, o.event_terms_id,
       o.subtotal,
       EXISTS (
           SELECT 1 FROM order_items oi
           JOIN ticket_types tt ON tt.id = oi.ticket_type_id
           WHERE oi.order_id = o.id AND NOT tt.is_visible
       ) AS is_registration
FROM orders o
JOIN order_statuses os ON os.id = o.status_id
WHERE o.id = $1;

-- name: GetOrderByNumber :one
SELECT o.id, o.order_number, o.buyer_name, o.buyer_email, o.buyer_phone, o.total_amount,
       os.name AS status,
       o.payment_provider, o.payment_url, o.email_sent, o.created_at, o.updated_at,
       o.payment_qr_string, o.payment_expires_at, o.terms_agreed_at, o.event_terms_id,
       o.subtotal,
       EXISTS (
           SELECT 1 FROM order_items oi
           JOIN ticket_types tt ON tt.id = oi.ticket_type_id
           WHERE oi.order_id = o.id AND NOT tt.is_visible
       ) AS is_registration
FROM orders o
JOIN order_statuses os ON os.id = o.status_id
WHERE o.order_number = $1;

-- Orders whose payment deadline has passed but which nothing has moved yet.
-- Oldest first, so the longest-held quota is released soonest. Uses the partial
-- index idx_orders_payment_expiry, which covers exactly this predicate.
--
-- THE ONE PLACE THE LITERAL ID IS REQUIRED. Everywhere else the status name is
-- resolved with a subquery; here it cannot be. A partial index predicate must
-- be immutable, so the index is defined `WHERE status_id = 1`, and PostgreSQL
-- only matches a partial index when the query predicate provably implies it at
-- PLAN time. A subquery is a runtime value, so `status_id = (SELECT …)` would
-- silently stop using the index and turn every sweeper tick into a sequential
-- scan of the whole order history. That is why migration 0013 pins the seeded
-- ids and SCHEMA.md documents 1 = PENDING as part of the contract (research R20).
-- name: ListOrdersDueForExpiry :many
SELECT o.id, o.order_number, os.name AS status, o.payment_expires_at
FROM orders o
JOIN order_statuses os ON os.id = o.status_id
WHERE o.status_id = 1 -- PENDING, pinned by migration 0013; see above
  AND o.payment_expires_at IS NOT NULL
  AND o.payment_expires_at <= $1
ORDER BY o.payment_expires_at
LIMIT $2;

-- name: ListOrderItemsByOrderID :many
SELECT id, order_id, ticket_type_id, package_id, quantity, price
FROM order_items
WHERE order_id = $1;

-- name: ListAttendeesByOrderID :many
SELECT id, order_id, ticket_type_id, package_id, name, email
FROM attendees
WHERE order_id = $1
ORDER BY id ASC;

-- name: ListTicketTypeIDsByOrderID :many
-- The distinct ticket types an order touches, package lines expanded through the
-- junction. Same shape as ListQuotaHoldsByOrderID but without the quantities and
-- without a transaction: this is a post-commit cache-scope lookup, not part of any
-- write.
--
-- It exists because `orders` carries no event_id — an order reaches its event only
-- through its lines. The restore path already gets these ids for free from the
-- holds it just returned; this is for the paths that restore nothing, above all
-- settlement, which still moves units between the admin breakdown's buckets and so
-- still invalidates that event's cached listings (spec 025 FR-014, R-004).
SELECT DISTINCT ticket_type_id
FROM (
    SELECT oi.ticket_type_id
    FROM order_items oi
    WHERE oi.order_id = sqlc.arg(order_id) AND oi.ticket_type_id IS NOT NULL

    UNION ALL

    SELECT pt.ticket_type_id
    FROM order_items oi
    JOIN package_tickets pt ON pt.package_id = oi.package_id
    WHERE oi.order_id = sqlc.arg(order_id) AND oi.package_id IS NOT NULL
) touched;

-- name: ListQuotaHoldsByOrderID :many
-- An order's total per-ticket-type hold, expanding package lines through the
-- junction. This is the exact inverse of the checkout aggregation, so restoring
-- returns precisely what deducting took.
--
-- ORDER BY ticket_type_id matches the deduction order, keeping restore on the same
-- deterministic lock sequence and out of deadlock range.
--
-- It reconstructs the hold from the package's CURRENT composition, which is why
-- composition edits are rejected while a PENDING order exists (research.md R-004).
SELECT ticket_type_id, SUM(qty)::int AS qty
FROM (
    SELECT oi.ticket_type_id, oi.quantity AS qty
    FROM order_items oi
    WHERE oi.order_id = sqlc.arg(order_id) AND oi.ticket_type_id IS NOT NULL

    UNION ALL

    SELECT pt.ticket_type_id, oi.quantity * pt.quantity AS qty
    FROM order_items oi
    JOIN package_tickets pt ON pt.package_id = oi.package_id
    WHERE oi.order_id = sqlc.arg(order_id) AND oi.package_id IS NOT NULL
) holds
GROUP BY ticket_type_id
ORDER BY ticket_type_id;

-- name: HasOrdersForPackage :one
-- Delete guard for a package. Both FKs are ON DELETE RESTRICT, so this must return
-- a clean 400 rather than letting a raw constraint violation surface.
SELECT (
    EXISTS (SELECT 1 FROM order_items oi WHERE oi.package_id = $1)
    OR
    EXISTS (SELECT 1 FROM attendees a WHERE a.package_id = $1)
) AS has_orders;

-- name: HasPendingOrdersForPackage :one
-- Composition-lock guard (research.md R-004): an open PENDING order holding this
-- package means its composition cannot change, or restoration after expiry would
-- put back a different amount than was deducted. PAID or terminal orders are not
-- a constraint — their hold is permanent.
SELECT EXISTS (
    SELECT 1 FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    WHERE oi.package_id = $1
      AND o.status_id = (SELECT ost.id FROM order_statuses ost WHERE ost.name = 'PENDING')
) AS has_pending;

-- OrderChecker (delete guards + derived sold counts) ------------------------
-- Both FKs onto ticket_types are ON DELETE RESTRICT, so a guard that inspects only
-- order_items would surface a raw constraint violation instead of the required 400
-- (constitution, Principle VI).

-- name: HasOrdersForTicketType :one
SELECT (
    EXISTS (SELECT 1 FROM order_items oi WHERE oi.ticket_type_id = $1)
    OR
    EXISTS (SELECT 1 FROM attendees a WHERE a.ticket_type_id = $1)
) AS has_orders;

-- name: HasOrdersForTicketTypes :one
SELECT (
    EXISTS (SELECT 1 FROM order_items oi WHERE oi.ticket_type_id = ANY(sqlc.arg(ids)::uuid[]))
    OR
    EXISTS (SELECT 1 FROM attendees a WHERE a.ticket_type_id = ANY(sqlc.arg(ids)::uuid[]))
) AS has_orders;

-- name: ListOrderStatuses :many
-- The order-status master list, in id order. Feeds the admin sold-count
-- breakdown, which reports one bucket per status (spec 025 FR-010).
--
-- DELIBERATELY not filtered by is_active. A status is retired by clearing that
-- flag, never by deleting the row (migration 0009), so a retired status can
-- still own historical orders. Filtering it out would drop those units from the
-- breakdown silently, and the buckets would stop summing to total units ordered
-- — FR-011's invariant, and the thing that makes the figures auditable.
SELECT id, name
FROM order_statuses
ORDER BY id;

-- name: SoldCountByTicketTypes :many
-- Derived, never stored (constitution, Critical Data Flow Rules). Batched over a
-- whole page of ticket types so admin listings issue one query, not N.
--
-- The UNION arm is not optional: a package line carries no ticket_type_id, so a
-- count reading only the first arm would under-report every bundled sale.
--
-- Attributed by the status of the order each line belongs to (spec 025 FR-002).
-- This is GROUPED, never FILTERED: a WHERE on status would answer one question
-- and silently discard every other line, where grouping keeps every line counted
-- and lets the buckets be checked against the total (FR-011). Reading this
-- without the orders join is the defect spec 025 exists to fix — it counted
-- unpaid holds and released orders as sales, so the figure only ever rose.
--
-- Both UNION arms must carry order_id: it is the only thing to join on, and an
-- arm that omitted it would drop every bundled sale from the attribution.
SELECT sales.ticket_type_id, os.name AS status, SUM(sales.qty)::bigint AS units
FROM (
    SELECT oi.order_id, oi.ticket_type_id, oi.quantity AS qty
    FROM order_items oi
    WHERE oi.ticket_type_id = ANY(sqlc.arg(ids)::uuid[])

    UNION ALL

    SELECT oi.order_id, pt.ticket_type_id, oi.quantity * pt.quantity AS qty
    FROM order_items oi
    JOIN package_tickets pt ON pt.package_id = oi.package_id
    WHERE oi.package_id IS NOT NULL
      AND pt.ticket_type_id = ANY(sqlc.arg(ids)::uuid[])
) sales
JOIN orders o ON o.id = sales.order_id
JOIN order_statuses os ON os.id = o.status_id
GROUP BY sales.ticket_type_id, os.name;

-- name: SoldCountByPackage :many
-- Derived count of how many units of each package have been ordered, used by the
-- admin package dashboard. A package line is stored once at the package's own
-- price, so there is no expansion arm here — one line, one package.
--
-- Attributed by order status for the same reason the ticket-type count is, and
-- with the same grouped-not-filtered rule (spec 025 FR-005).
SELECT oi.package_id, os.name AS status, SUM(oi.quantity)::bigint AS units
FROM order_items oi
JOIN orders o ON o.id = oi.order_id
JOIN order_statuses os ON os.id = o.status_id
WHERE oi.package_id = ANY(sqlc.arg(ids)::uuid[])
GROUP BY oi.package_id, os.name;

-- Admin read-only views ----------------------------------------------------

-- Spec 021: the admin lists are paginated. Each list read is a PAIR — a count
-- and a page — and the pair MUST share one WHERE clause verbatim. The count runs
-- first because clamping an out-of-range page to the last one needs the total
-- before the slice is taken, and a page read past the end comes back empty with
-- nothing to clamp against (spec 021 research R3).
--
-- Every ORDER BY here ends in a primary key. That is not decoration: without a
-- total order, PostgreSQL may return rows tied on the leading key in different
-- relative orders for two different OFFSETs, which shows an operator a duplicate
-- on page 2 while hiding a different record entirely (spec 021 research R4).

-- name: CountOrdersAdmin :one
-- Pairs with ListOrdersAdmin below. Keep the two WHERE clauses identical.
SELECT count(*)
FROM orders o
JOIN order_statuses os ON os.id = o.status_id
WHERE (sqlc.narg(status)::text IS NULL OR os.name = sqlc.narg(status)::text)
  AND (
        sqlc.narg(ticket_type_ids)::uuid[] IS NULL
        OR EXISTS (
            SELECT 1 FROM order_items oi
            WHERE oi.order_id = o.id
              AND oi.ticket_type_id = ANY(sqlc.narg(ticket_type_ids)::uuid[])
        )
      )
  AND (
        sqlc.narg(search)::text IS NULL
        OR o.order_number ILIKE '%' || sqlc.narg(search)::text || '%'
        OR o.buyer_name   ILIKE '%' || sqlc.narg(search)::text || '%'
        OR o.buyer_email  ILIKE '%' || sqlc.narg(search)::text || '%'
      );

-- name: ListOrdersAdmin :many
-- The `status` filter parameter is still the NAME the admin UI sends; it is
-- matched against the joined master row rather than a column on orders.
SELECT o.id, o.order_number, o.buyer_name, o.buyer_email, o.buyer_phone, o.total_amount,
       os.name AS status,
       o.payment_provider, o.payment_url, o.email_sent,
       EXISTS (
           SELECT 1 FROM order_items oi
           JOIN ticket_types tt ON tt.id = oi.ticket_type_id
           WHERE oi.order_id = o.id AND NOT tt.is_visible
       ) AS is_registration,
       o.created_at, o.updated_at
FROM orders o
JOIN order_statuses os ON os.id = o.status_id
WHERE (sqlc.narg(status)::text IS NULL OR os.name = sqlc.narg(status)::text)
  AND (
        sqlc.narg(ticket_type_ids)::uuid[] IS NULL
        OR EXISTS (
            SELECT 1 FROM order_items oi
            WHERE oi.order_id = o.id
              AND oi.ticket_type_id = ANY(sqlc.narg(ticket_type_ids)::uuid[])
        )
      )
  AND (
        sqlc.narg(search)::text IS NULL
        OR o.order_number ILIKE '%' || sqlc.narg(search)::text || '%'
        OR o.buyer_name   ILIKE '%' || sqlc.narg(search)::text || '%'
        OR o.buyer_email  ILIKE '%' || sqlc.narg(search)::text || '%'
      )
ORDER BY o.created_at DESC, o.id DESC
LIMIT sqlc.arg(row_limit)::int OFFSET sqlc.arg(row_offset)::int;

-- name: CountAttendeesAdmin :one
-- Pairs with ListAttendeesAdmin below. Keep the two WHERE clauses identical.
--
-- IT COUNTS TICKETS, NOT SLOTS (spec 027 FR-266). It counted attendee rows until
-- 2026-09-14, and the list counted the same thing. Both changed together, and
-- they must keep changing together: a count over a different set than the list
-- leaves the pager claiming rows the list cannot produce.
SELECT count(*)
FROM tickets t
JOIN attendees a ON a.id = t.attendee_id
JOIN orders o ON o.id = a.order_id
JOIN master_ticket_status ts ON ts.id = t.status_id
LEFT JOIN users scanner ON scanner.id = t.validated_by
WHERE (sqlc.narg(order_id)::uuid IS NULL OR a.order_id = sqlc.narg(order_id)::uuid)
  AND (
        sqlc.narg(ticket_type_ids)::uuid[] IS NULL
        OR a.ticket_type_id = ANY(sqlc.narg(ticket_type_ids)::uuid[])
      )
  AND (
        sqlc.narg(search)::text IS NULL
        OR a.name        ILIKE '%' || sqlc.narg(search)::text || '%'
        OR t.ticket_code ILIKE '%' || sqlc.narg(search)::text || '%'
      )
  AND (
        sqlc.narg(kind)::text IS NULL
        OR (sqlc.narg(kind)::text = 'package' AND a.package_id IS NOT NULL)
        OR (sqlc.narg(kind)::text = 'single'  AND a.package_id IS NULL)
      )
  AND (sqlc.narg(status)::text IS NULL OR ts.name = sqlc.narg(status)::text)
  AND (sqlc.narg(scanned_by)::uuid IS NULL OR t.validated_by = sqlc.narg(scanned_by)::uuid)
  AND (sqlc.narg(validated_from)::timestamptz IS NULL OR t.validated_at >= sqlc.narg(validated_from)::timestamptz)
  AND (sqlc.narg(validated_to)::timestamptz IS NULL OR t.validated_at <= sqlc.narg(validated_to)::timestamptz);

-- name: ListAttendeesAdmin :many
-- The Attendance Overview's rows (spec 027 FR-266, FR-267, FR-270).
--
-- ═════════════════════════════════════════════════════════════════════════════
-- EVERY ROW IS AN ISSUED TICKET. THE TICKET JOIN USED TO BE `LEFT` AND IS NOT.
--
-- This comment used to say the opposite, at length: that an attendee slot is
-- created at BOOKING, that the list legitimately held people whose order was
-- PENDING or EXPIRED, and that an INNER JOIN here would be "a data-loss bug that
-- reads as a filtering preference". That was correct for a list of ATTENDEES.
--
-- FR-266 makes this a list of TICKETS, and reverses it deliberately. Every column
-- the surface renders — the code, the admission time, the scanner, the status —
-- is a property of a ticket, and the status vocabulary has no word for a row
-- holding none. A booking that never settled is on the ORDERS page, which is the
-- surface that can act on it.
--
-- So `ticket_status` is NO LONGER NULLABLE, and the "No ticket yet" rendering it
-- required is gone with it.
--
-- `CountAttendeesAdmin` above and `CountAttendeesByTicketStatusAdmin` now join
-- the same way. The asymmetry those comments used to record — one counting
-- holders while the list counted slots — no longer exists.
-- ═════════════════════════════════════════════════════════════════════════════
--
-- SEARCH MATCHES THE NAME AND THE TICKET CODE, AND NOTHING ELSE (FR-270).
-- It matched `a.email` and `o.order_number` until 2026-09-14. Spec 022 FR-053's
-- recovery route — find a registration by partial email — MOVED to the orders
-- list, whose search already covers `buyer_email` and whose registration orders
-- carry the registrant as buyer. Narrowing that list would break FR-053.
--
-- ILIKE with leading wildcards cannot use a btree index and will seq-scan. That
-- is accepted: this is an authenticated, low-frequency admin read, unlike the
-- registration write path where a scan sat inside a quota row lock.
--
-- `is_registration` and its EXISTS subquery are GONE with the Origin column
-- (FR-267), as is `order_number` — nothing renders either, and a field nothing
-- reads is how the next reader concludes the column is still there.
SELECT a.id, a.order_id, a.ticket_type_id, a.name, a.email,
       t.ticket_code,
       -- The kind, not the product (FR-267). A boolean rather than a name, so no
       -- ticket-type or package lookup enters this query at all.
       (a.package_id IS NOT NULL)::bool AS is_package,
       t.validated_at,
       -- The scanner's display name. NULL for a ticket not yet admitted and for
       -- one admitted before migration 000051 -- both render a hyphen.
       --
       -- THE FIRST order -> auth JOIN IN THIS DOMAIN. Principle II permits it on
       -- a READ; the write that stamps `validated_by` stays wholly inside the
       -- ticket domain and joins nothing. cmd/api/architecture_test.go inspects
       -- Go imports only and cannot see this, which is why it is recorded here.
       scanner.display_name AS scanner_name,
       ts.name AS ticket_status
FROM tickets t
JOIN attendees a ON a.id = t.attendee_id
JOIN orders o ON o.id = a.order_id
JOIN master_ticket_status ts ON ts.id = t.status_id
LEFT JOIN users scanner ON scanner.id = t.validated_by
WHERE (sqlc.narg(order_id)::uuid IS NULL OR a.order_id = sqlc.narg(order_id)::uuid)
  AND (
        sqlc.narg(ticket_type_ids)::uuid[] IS NULL
        OR a.ticket_type_id = ANY(sqlc.narg(ticket_type_ids)::uuid[])
      )
  AND (
        sqlc.narg(search)::text IS NULL
        OR a.name        ILIKE '%' || sqlc.narg(search)::text || '%'
        OR t.ticket_code ILIKE '%' || sqlc.narg(search)::text || '%'
      )
  AND (
        sqlc.narg(kind)::text IS NULL
        OR (sqlc.narg(kind)::text = 'package' AND a.package_id IS NOT NULL)
        OR (sqlc.narg(kind)::text = 'single'  AND a.package_id IS NULL)
      )
  AND (sqlc.narg(status)::text IS NULL OR ts.name = sqlc.narg(status)::text)
  AND (sqlc.narg(scanned_by)::uuid IS NULL OR t.validated_by = sqlc.narg(scanned_by)::uuid)
  -- A range applied bounds the list by ADMISSION time, so every unadmitted
  -- ticket drops out: `validated_at` is NULL and NULL fails both comparisons
  -- (FR-264). That is the requirement, not an accident of three-valued logic.
  AND (sqlc.narg(validated_from)::timestamptz IS NULL OR t.validated_at >= sqlc.narg(validated_from)::timestamptz)
  AND (sqlc.narg(validated_to)::timestamptz IS NULL OR t.validated_at <= sqlc.narg(validated_to)::timestamptz)
-- Most recently validated first (FR-263), then the ticket's issue moment, then
-- the name. `a.id` last breaks the tie that the rest leaves open constantly: one
-- order's attendees share an issue time, and two people with the same name in
-- one order is ordinary rather than exotic. Without it the total order is not
-- stable and a row can appear on two pages (spec 021 research R4).
ORDER BY t.validated_at DESC NULLS LAST, t.created_at DESC, a.name ASC, a.id ASC
LIMIT sqlc.arg(row_limit)::int OFFSET sqlc.arg(row_offset)::int;

-- Spec 008: two-phase booking ------------------------------------------------

-- name: CreateBookedOrder :one
-- Booking (TX-B): the order exists before any contact identity — those columns
-- stay NULL until checkout. payment_expires_at carries the 1-hour hold.
--
-- Wrapped in a CTE because RETURNING cannot join: the insert resolves PENDING to
-- its id, then the outer select joins the master list back so the caller still
-- receives `status` as the NAME, with the same NOT NULL string type as every
-- other order read (research R19).
WITH inserted AS (
    INSERT INTO orders (order_number, total_amount, subtotal, status_id, payment_expires_at)
    VALUES ($1, $2, $3, (SELECT ost.id FROM order_statuses ost WHERE ost.name = 'PENDING'), $4)
    RETURNING id, order_number, buyer_name, buyer_email, buyer_phone, total_amount,
              status_id, payment_provider, payment_url, email_sent, created_at,
              updated_at, payment_qr_string, payment_expires_at, terms_agreed_at,
              event_terms_id, subtotal
)
SELECT i.id, i.order_number, i.buyer_name, i.buyer_email, i.buyer_phone, i.total_amount,
       os.name AS status,
       i.payment_provider, i.payment_url, i.email_sent, i.created_at, i.updated_at,
       i.payment_qr_string, i.payment_expires_at, i.terms_agreed_at, i.event_terms_id,
       i.subtotal,
       EXISTS (
           SELECT 1 FROM order_items oi
           JOIN ticket_types tt ON tt.id = oi.ticket_type_id
           WHERE oi.order_id = i.id AND NOT tt.is_visible
       ) AS is_registration
FROM inserted i
JOIN order_statuses os ON os.id = i.status_id;

-- name: CreateRegistrationOrder :one
-- Spec 022: the free-registration order. Created FINAL — PAID, zero total — in one
-- statement.
--
-- NOTHING marks it as a registration. The distinction is DERIVED from the ticket
-- type its single line references (decision reversed 2026-08-20), so
-- `is_registration` in the row this returns is necessarily FALSE: the line is
-- inserted after this statement, so at this instant the order has no items to
-- derive from. No caller reads it from here — the delivery path re-reads through
-- GetOrderByID once the line exists — and it is returned only because the Go layer
-- casts this row to GetOrderByIDRow and the two column lists must match.
--
-- Everything is inline BECAUSE IT HAS TO BE. The two obvious "insert then patch"
-- queries are both guarded on PENDING and would silently affect zero rows here:
-- UpdateOrderBuyer and RecordTermsAgreement. Their repository wrappers map "0
-- rows" to false, which the service reports as 410 ORDER_EXPIRED — so a
-- registration that actually succeeded would be reported to the guest as gone.
--
-- buyer_email in particular is load-bearing: notification.SendTicketEmail reads
-- orders.buyer_email and refuses an empty snapshot outright, so a registration
-- that left it NULL would issue a ticket and then silently fail to deliver it —
-- after the guest has already been told it was sent (spec 022 FR-039e).
--
-- payment_expires_at is left NULL, not set: it is what every order read renders a
-- live countdown from, and what the expiry sweeper's partial index selects on.
-- A registration is already final and must never look payable or be swept.
--
-- No order_fees rows accompany this insert and no payments row ever will
-- (FR-027, FR-029). Constitution Principle IV v5.0.0 admits this as the one path
-- to PAID without a gateway.
--
-- Same CTE shape as CreateBookedOrder, and the same column list: the Go layer
-- casts this row to GetOrderByIDRow, so the two must stay identical.
WITH inserted AS (
    INSERT INTO orders (order_number, total_amount, subtotal, status_id,
                        buyer_name, buyer_email, buyer_phone,
                        terms_agreed_at, event_terms_id)
    VALUES ($1, 0, 0, (SELECT ost.id FROM order_statuses ost WHERE ost.name = 'PAID'),
            $2, $3, $4, now(), $5)
    RETURNING id, order_number, buyer_name, buyer_email, buyer_phone, total_amount,
              status_id, payment_provider, payment_url, email_sent, created_at,
              updated_at, payment_qr_string, payment_expires_at, terms_agreed_at,
              event_terms_id, subtotal
)
SELECT i.id, i.order_number, i.buyer_name, i.buyer_email, i.buyer_phone, i.total_amount,
       os.name AS status,
       i.payment_provider, i.payment_url, i.email_sent, i.created_at, i.updated_at,
       i.payment_qr_string, i.payment_expires_at, i.terms_agreed_at, i.event_terms_id,
       i.subtotal,
       EXISTS (
           SELECT 1 FROM order_items oi
           JOIN ticket_types tt ON tt.id = oi.ticket_type_id
           WHERE oi.order_id = i.id AND NOT tt.is_visible
       ) AS is_registration
FROM inserted i
JOIN order_statuses os ON os.id = i.status_id;

-- Spec 022 FR-023: there is deliberately NO per-address query here.
--
-- An earlier draft carried EmailHasIssuedTicketForEvent (does this address
-- already hold a place at this event?) and LockRegistrationIdentity (an advisory
-- xact lock keyed on event+lower(email), taken first so the check above was not
-- a read-then-write race). Both are gone: the rule they enforced was removed,
-- and an address may now register as many times as remaining quota allows.
--
-- Nothing in the registration write path may be keyed on the email address
-- (FR-023a). Two submissions of one address must not contend, which is why the
-- lock went with the check rather than being kept "just in case" — a lock with
-- no invariant to protect is pure serialisation of the hot path.

-- name: CreateAttendeeSlot :one
-- An EMPTY slot: ticket-type-bound at booking, identity filled at checkout.
-- package_unit ties bundle slots to their purchased unit (spec 010).
--
-- THE HANDLE IS STAMPED HERE, not at checkout (spec 027).
--
-- Every attendee row therefore has one from the moment it exists, so no reader
-- has to handle a NULL and no later path can forget to fill it. The prefix is
-- the EVENT's, reached through the ticket type because `attendees` deliberately
-- carries no event_id, and COALESCEd to 'user' so an event whose settings row
-- is somehow missing still produces a usable handle rather than NULL.
--
-- Eight digits, and NOT unique. It is a display handle: the ledger keys on
-- email and always did. A UNIQUE constraint would turn a random collision into
-- a refused booking, which is a worse failure than two visitors sharing a
-- label at one event.
INSERT INTO attendees (order_id, ticket_type_id, package_id, package_unit, username)
VALUES ($1, $2, $3, $4,
        COALESCE(
            -- The prefix lives on `events` (migration 000039). It used to be
            -- read from `event_point_settings`, which had the order domain
            -- reaching into a points table to build a display handle; this
            -- reads the row `ticket_types` already points at.
            -- `FOR SHARE OF e` closes the race with a PREFIX CHANGE (spec 029
            -- FR-037, research R11). Without it a booking can read the old
            -- prefix, sit uncommitted while the re-issue runs — which cannot
            -- see an uncommitted row — and then commit a handle under a prefix
            -- that no longer exists. The lock makes the two orders: either this
            -- booking waits and reads the new prefix, or the re-issue waits and
            -- then updates this row. Share locks do not conflict with each
            -- other, so bookings never wait on bookings.
            (SELECT e.username_prefix
               FROM ticket_types tt
               JOIN events e ON e.id = tt.event_id
              WHERE tt.id = $2
                FOR SHARE OF e),
            'user'
        ) || '_' || lpad((floor(random() * 100000000))::bigint::text, 8, '0'))
RETURNING id, order_id, ticket_type_id, package_id, package_unit, name, email, phone, dob, gender_id, username;

-- name: CreateAttendeeSlots :batchexec
-- EVERY slot of one booking, in ONE round trip. Byte-identical row semantics to
-- CreateAttendeeSlot above — it is the same statement without the RETURNING —
-- pipelined through pgx's SendBatch rather than sent one at a time.
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THIS RUNS INSIDE THE QUOTA ROW LOCK, WHICH IS THE WHOLE REASON IT EXISTS.
--
-- Booking held the quota `UPDATE`'s row lock and then inserted slots ONE AT A
-- TIME, nested three deep — per item, per bundle unit, per ticket type. A
-- ten-unit bundle over three ticket types is sixty sequential round trips with
-- every concurrent buyer of those types queued behind them. The file already
-- argued this for its fee read ("a second round trip here takes a second pool
-- connection while quota row locks are held"); the slot writes were simply
-- never held to it.
--
-- Because it is the same statement N times rather than one set-based statement,
-- every per-row guarantee is preserved by construction: `random()` still gives
-- each slot its own eight digits, and `FOR SHARE OF e` is still taken per row,
-- so the prefix-change race (spec 029 FR-037, research R11) stays closed. The
-- win is purely that the N statements travel together.
--
-- NOT `:copyfrom`, which is faster still and cannot be used: COPY takes literal
-- column values, and the username here is computed by a locking subquery.
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO attendees (order_id, ticket_type_id, package_id, package_unit, username)
VALUES ($1, $2, $3, $4,
        COALESCE(
            (SELECT e.username_prefix
               FROM ticket_types tt
               JOIN events e ON e.id = tt.event_id
              WHERE tt.id = $2
                FOR SHARE OF e),
            'user'
        ) || '_' || lpad((floor(random() * 100000000))::bigint::text, 8, '0'));

-- name: RecordTermsAgreement :execrows
-- Same "Agree" click as booking, its own call. Guarded on PENDING; idempotent
-- because re-stamping the same agreement is harmless.
UPDATE orders
SET terms_agreed_at = now(), event_terms_id = $2, updated_at = now()
WHERE orders.id = $1 AND status_id = (SELECT ost.id FROM order_statuses ost WHERE ost.name = 'PENDING');

-- name: UpdateOrderBuyer :execrows
-- Checkout TX-D: the primary contact — a snapshot of the TOPMOST holder form
-- (first slot group in canonical slot order, spec 011). Only what downstream
-- consumes is kept: name/email/phone (gateway customer, admin list, delivery
-- fallback).
UPDATE orders
SET buyer_name = $2, buyer_email = $3, buyer_phone = $4, updated_at = now()
WHERE orders.id = $1 AND status_id = (SELECT ost.id FROM order_statuses ost WHERE ost.name = 'PENDING');

-- name: ListActiveGenders :many
-- The gender master list as the FORMS' OPTIONS (clarified 2026-08-05): active
-- entries only, and it must stay that way. Spec 011 FR-031 widens one card's
-- option list to show a gender that card already holds; it does not widen this.
SELECT id, name FROM genders WHERE is_active ORDER BY name;

-- name: ListGenders :many
-- Every gender, active or not, as checkout needs it (spec 011 FR-031, clarified
-- 2026-08-19). Deactivating an entry never rewrites a stored reference, so a
-- restored form can submit a gender this list still knows and ListActiveGenders
-- no longer offers. Checkout resolves gender_id from here — the active-only map
-- yields the zero value for a retired name, which is an invalid foreign key
-- rather than a refusal.
SELECT id, name, is_active FROM genders ORDER BY name;

-- name: UpdateAttendeeDetails :execrows
-- Checkout TX-D: fills one slot. order_id in the predicate stops a forged slot
-- id from writing into another order's attendee. gender_id references the
-- master row whose NAME the request carried (spec 011, FR-018).
--
-- THE HANDLE IS RECONCILED HERE (spec 027 FR-169, amended).
--
-- One address at one event has ONE handle, because a balance is keyed on the
-- address: someone holding three tickets is one competitor whose points merge
-- into one leaderboard row, and that row must have one name. The slot was
-- stamped a provisional handle at creation, when the address was not yet known
-- — this is the first moment it is.
--
-- So the row ADOPTS whatever handle that address already uses at this event, or
-- keeps its own when it is the first. COALESCE is what makes "keep your own"
-- the fallback rather than a NULL, so the column stays NOT NULL throughout and
-- no reader ever meets an unstamped row.
--
-- The parameters are NAMED rather than positional, because `email` is used
-- three times with a cast — as the assignment, as the blank guard, and as the
-- match — and a positional `$4::text` loses its column name in generation,
-- arriving as `Column4`.
--
-- A BLANK address adopts nothing. Attendees with no address are not one person,
-- and merging them would put every anonymous holder at an event under a single
-- name — the same refusal `PlaceholderEmail` already makes in the ledger.
UPDATE attendees
SET name = sqlc.arg(name), email = sqlc.arg(email)::text, phone = sqlc.arg(phone),
    dob = sqlc.arg(dob), gender_id = sqlc.arg(gender_id),
    username = COALESCE(
        (SELECT peer.username
           FROM attendees peer
           JOIN ticket_types peer_tt ON peer_tt.id = peer.ticket_type_id
           JOIN orders peer_o        ON peer_o.id = peer.order_id
          WHERE peer.id <> attendees.id
            AND btrim(COALESCE(sqlc.arg(email)::text, '')) <> ''
            AND lower(peer.email) = lower(btrim(sqlc.arg(email)::text))
            -- The event this row belongs to, with `FOR SHARE OF e` for the
            -- prefix change's sake (research R11): this statement can COPY a
            -- peer's default handle, so it has to be ordered against a re-issue
            -- exactly as the slot INSERT is — otherwise a checkout adopts a
            -- handle the re-issue has already rewritten.
            AND peer_tt.event_id = (SELECT own_e.id
                                      FROM ticket_types own_tt
                                      JOIN events own_e ON own_e.id = own_tt.event_id
                                     WHERE own_tt.id = attendees.ticket_type_id
                                       FOR SHARE OF own_e)
          -- The same deterministic winner the backfill used: earliest booking,
          -- id breaking the tie. Both places must agree, or a row reconciled at
          -- checkout could disagree with one the migration already collapsed.
          ORDER BY peer_o.created_at, peer.id
          LIMIT 1),
        attendees.username)
WHERE attendees.id = sqlc.arg(id) AND attendees.order_id = sqlc.arg(order_id);


-- name: UpdatePaymentDetailsIfUnstarted :execrows
-- Checkout TX-P: stamps the gateway session and the payment window, guarded so
-- a concurrent checkout cannot overwrite a live QR.
UPDATE orders
SET payment_url = $2,
    payment_provider = $3,
    payment_qr_string = $4,
    payment_expires_at = $5,
    updated_at = now()
WHERE orders.id = $1
  AND status_id = (SELECT ost.id FROM order_statuses ost WHERE ost.name = 'PENDING')
  AND payment_qr_string IS NULL;

-- name: GetOrderWithTermsByNumber :one
-- The 008 guest read: everything the order page needs to pick its screen. The
-- screen it picks is chosen from the status NAME, which the join preserves.
SELECT o.id, o.order_number, o.buyer_name, o.buyer_email, o.buyer_phone, o.total_amount,
       os.name AS status,
       o.payment_provider, o.payment_url, o.email_sent, o.created_at, o.updated_at,
       o.payment_qr_string, o.payment_expires_at, o.terms_agreed_at, o.event_terms_id,
       o.subtotal
FROM orders o
JOIN order_statuses os ON os.id = o.status_id
WHERE o.order_number = $1;

-- name: ListAttendeeSlotsByOrderID :many
-- Slot list incl. the 008 detail columns and the human ticket-type name.
-- Ordering (spec 010): standalone slots first, then bundle slots contiguous
-- per (package_id, package_unit), so one visitor form maps to one unit. The
-- FIRST row of this ordering is the order's primary contact (spec 011).
-- gender comes back as BOTH the master row's id and its NAME (spec 011 FR-035,
-- clarified 2026-08-24). Not redundancy: a form submits the id, a guest is shown
-- the name, and a RETIRED entry is absent from the active master list — so a
-- client given only one of the two could not resolve the other, and FR-031's
-- restored form would break in one direction or the other. LEFT JOIN: an
-- unfilled slot is NULL in both.
SELECT a.id, a.order_id, a.ticket_type_id, a.package_id, a.package_unit,
       a.name, a.email, a.phone, a.dob, a.gender_id, g.name AS gender,
       tt.name AS ticket_type_name
FROM attendees a
JOIN ticket_types tt ON tt.id = a.ticket_type_id
LEFT JOIN genders g ON g.id = a.gender_id
WHERE a.order_id = $1
ORDER BY a.package_id NULLS FIRST, a.package_unit ASC, a.id ASC;

-- name: GetOrderEventID :one
-- The event an order belongs to, resolved through its attendee slots (every
-- booked order has at least one, and each slot binds a concrete ticket type).
SELECT tt.event_id
FROM attendees a
JOIN ticket_types tt ON tt.id = a.ticket_type_id
WHERE a.order_id = $1
LIMIT 1;

-- Fees (master + per-order snapshot; clarified 2026-08-05) -------------------

-- name: ListActiveFeesForEvent :many
-- THE BOOKING READ (spec 027 FR-228). The UNION of both scopes: every active
-- global row, plus every active row of the event this booking names.
--
-- ONE query, deliberately. This runs on the BOOKING TRANSACTION, inside the
-- quota row lock — a second round trip here takes a second pool connection
-- while that lock is held and starves the pool under load. Two scopes must not
-- become two reads, and neither may become a cache read.
--
-- GLOBALS FIRST, then position. `event_id IS NOT NULL` sorts false before true,
-- which puts the globals ahead without a CASE. This is PRESENTATION ONLY: a
-- PERCENT fee is computed against the subtotal and a FIXED one is flat, so no
-- fee is ever computed on another fee and the total cannot change with the
-- order. Do not "fix" this into something the total depends on.
SELECT id, name, fee_type, value, position
FROM fees
WHERE is_active
  AND (event_id IS NULL OR event_id = sqlc.arg(event_id)::uuid)
ORDER BY (event_id IS NOT NULL), position, name, id;

-- name: CountGlobalFees :one
-- Pairs with ListGlobalFees below.
SELECT count(*) FROM fees WHERE event_id IS NULL;

-- name: ListGlobalFees :many
-- The Super Admin's standalone /super-admin/fees page: GLOBAL rows only, active
-- or not. This is the only surface that edits them (FR-228).
SELECT id, name, fee_type, value, position, is_active, created_at, updated_at, event_id
FROM fees
WHERE event_id IS NULL
ORDER BY position, name, id
LIMIT sqlc.arg(row_limit)::int OFFSET sqlc.arg(row_offset)::int;

-- name: CountFeesForEvent :one
-- Pairs with ListFeesForEvent below.
SELECT count(*) FROM fees
WHERE event_id IS NULL OR event_id = sqlc.arg(event_id)::uuid;

-- name: ListFeesForEvent :many
-- The event detail's Fee tab: the UNION, both scopes, active or not. The
-- caller marks each row's `editable` from its scope and the actor's role — the
-- global rows are read-only for EVERY role, the Super Admin included, because
-- editing one from inside a single event's page reprices every event.
--
-- `id` last for the same total-ordering reason as the lists above: two fees may
-- share a position and a name.
SELECT id, name, fee_type, value, position, is_active, created_at, updated_at, event_id
FROM fees
WHERE event_id IS NULL OR event_id = sqlc.arg(event_id)::uuid
ORDER BY (event_id IS NOT NULL), position, name, id
LIMIT sqlc.arg(row_limit)::int OFFSET sqlc.arg(row_offset)::int;

-- name: GetFee :one
-- Resolves a fee's SCOPE before a write is authorised. `event_id` is what says
-- whether the caller may touch it at all: an Admin may write only rows carrying
-- their own event, and no role may write a global row from an event surface.
SELECT id, name, fee_type, value, position, is_active, created_at, updated_at, event_id
FROM fees
WHERE id = $1;

-- name: ActiveGlobalFeeNameExists :one
-- A COLLISION NO INDEX CAN REFUSE (spec 027 FR-228). An event fee named for an
-- active global fee is two legitimately distinct rows — they differ in event_id
-- — so the partial unique indexes cannot reject it. Both would then be applied
-- and the order would carry two 'PPN' lines and charge twice.
--
-- It must be refused at WRITE TIME, by both fee surfaces. It cannot be caught
-- afterwards: order_fees freezes whatever was computed.
SELECT EXISTS (
    SELECT 1 FROM fees
    WHERE event_id IS NULL
      AND is_active
      AND lower(name) = lower(sqlc.arg(name)::text)
      AND id <> sqlc.arg(exclude_id)::uuid
);

-- name: CreateFee :one
-- `event_id` NULL creates a GLOBAL fee; a value creates an EVENT fee. Scope is
-- set once, at creation — UpdateFee deliberately cannot move a row between
-- scopes (see there).
INSERT INTO fees (name, fee_type, value, position, is_active, event_id)
VALUES ($1, $2, $3, $4, $5, sqlc.narg(event_id)::uuid)
RETURNING id, name, fee_type, value, position, is_active, created_at, updated_at, event_id;

-- name: UpdateFee :one
-- `event_id` IS DELIBERATELY NOT SETTABLE HERE. A fee's scope is immutable
-- after creation: promoting an event fee to global would silently start
-- charging every other event in the product, and demoting a global one would
-- silently stop charging them. Either is a pricing change disguised as an edit.
-- Delete and recreate to change scope, which at least reads as what it is.
UPDATE fees
SET name = $2, fee_type = $3, value = $4, position = $5, is_active = $6, updated_at = now()
WHERE id = $1
RETURNING id, name, fee_type, value, position, is_active, created_at, updated_at, event_id;

-- name: DeleteFee :execrows
DELETE FROM fees WHERE id = $1;

-- name: CreateOrderFee :exec
-- Booking (TX-B): freezes one computed fee line onto the order.
INSERT INTO order_fees (order_id, name, amount, position)
VALUES ($1, $2, $3, $4);

-- name: ListOrderFeesByOrderID :many
SELECT id, name, amount, position
FROM order_fees
WHERE order_id = $1
ORDER BY position, name;

-- name: UpdateOrderStatusFromReleased :execrows
-- Settle-after-expiry only (FR-019): move an order out of a RELEASED state into
-- PAID because the gateway redelivered a notification saying it was paid.
--
-- The query can express any from→to move; the payment domain cannot ask for one.
-- Its adapter binds both statuses at the call site to EXPIRED → PAID, which is
-- what makes FR-019d — never revive an order the gateway itself cancelled —
-- unreachable by construction rather than by a caller remembering the rule.
--
-- Guarded on the order still being in the state the caller saw, for the same
-- reason UpdateOrderStatusIfPending is guarded on PENDING: two deliveries of the
-- same resend must produce one transition, not two, or the re-deduction that
-- accompanies it would run twice and oversell.
--
-- Nothing here is reachable by a person asserting a payment. FR-022d forbids that
-- outright, and there is no endpoint, service method, or interface that offers it.
UPDATE orders
SET status_id = (SELECT ost.id FROM order_statuses ost WHERE ost.name = sqlc.arg(status)),
    updated_at = now()
WHERE orders.id = $1
  AND status_id = (SELECT ost.id FROM order_statuses ost WHERE ost.name = sqlc.arg(from_status));

-- name: CountOrdersByStatusAdmin :many
-- The orders page's summary cards (spec 027 FR-234).
--
-- ═════════════════════════════════════════════════════════════════════════════
-- THIS IS `CountOrdersAdmin`'s WHERE CLAUSE **MINUS THE STATUS PREDICATE**, AND
-- THE OMISSION IS DELIBERATE.
--
-- Those two carry the standing instruction "keep the two WHERE clauses
-- identical". This is now the THIRD query on that clause and the only one that
-- differs — because the cards must narrow with the search and the event filter
-- so they agree with the rows beneath them, while NOT narrowing with the status
-- filter, which is how an operator switches between statuses. Restoring the
-- predicate makes every card report either its own count or zero, which reads
-- as a filtering bug rather than as a copied line.
-- ═════════════════════════════════════════════════════════════════════════════
--
-- IT COUNTS ORDERS, NOT UNITS. `sold_by_status` breaks the same four statuses
-- down by UNITS against a ticket type; a three-ticket order is ONE row here and
-- THREE units there. The two must not borrow each other's vocabulary.
--
-- A free registration is counted under PAID like any other settled order. That
-- diverges from the revenue figures (FR-233), which exclude it because they
-- measure money — recorded at the DTO so neither surface gets "corrected".
--
-- A status with no orders produces NO ROW. The caller zero-fills from the
-- master list; rendering only what this returns makes a status vanish from the
-- card row, which reads as a broken card rather than an empty bucket.
SELECT os.name AS status, count(*)::bigint AS total
FROM orders o
JOIN order_statuses os ON os.id = o.status_id
WHERE (
        sqlc.narg(ticket_type_ids)::uuid[] IS NULL
        OR EXISTS (
            SELECT 1 FROM order_items oi
            WHERE oi.order_id = o.id
              AND oi.ticket_type_id = ANY(sqlc.narg(ticket_type_ids)::uuid[])
        )
      )
  AND (
        sqlc.narg(search)::text IS NULL
        OR o.order_number ILIKE '%' || sqlc.narg(search)::text || '%'
        OR o.buyer_name   ILIKE '%' || sqlc.narg(search)::text || '%'
        OR o.buyer_email  ILIKE '%' || sqlc.narg(search)::text || '%'
      )
GROUP BY os.name;

-- name: CountAttendeesByTicketStatusAdmin :many
-- The Attendance Overview's summary cards (spec 027 FR-235, relabelled FR-260).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- IT COUNTS TICKET HOLDERS -- AND SO DOES THE LIST NOW. THE GAP IS CLOSED.
--
-- This comment used to explain an asymmetry: the INNER JOIN here counted
-- HOLDERS while `ListAttendeesAdmin` LEFT-joined and returned slots too, so the
-- cards and the rows deliberately counted different sets.
--
-- FR-266 makes every row of that list an issued ticket, so both now join the
-- same way and `ticket_holders` equals the list's row total for any given
-- filter. A reader hunting for the difference this comment used to describe
-- will not find one.
-- ─────────────────────────────────────────────────────────────────────────────
--
-- IT NARROWS BY EVERY FILTER EXCEPT `status` (FR-260). The type, scanner and
-- date-window predicates are here; the status one is NOT, and its absence is
-- deliberate: the cards are NAVIGATION (FR-234), so selecting one status must
-- leave the other three readable rather than collapsing them to zero.
--
-- THE DATE WINDOW MAKES THE ARITHMETIC LOOK WRONG, AND IT IS NOT. Bounding on
-- `validated_at` keeps only admitted tickets, so the ACTIVE bucket reads 0 and
-- the total equals USED + REVOKED (FR-264). A later "fix" that made ACTIVE
-- non-zero under a window would be reintroducing unadmitted rows the window
-- exists to exclude.
SELECT ts.name AS status, count(*)::bigint AS total
FROM tickets t
JOIN attendees a ON a.id = t.attendee_id
JOIN orders o ON o.id = a.order_id
JOIN master_ticket_status ts ON ts.id = t.status_id
WHERE (
        sqlc.narg(ticket_type_ids)::uuid[] IS NULL
        OR a.ticket_type_id = ANY(sqlc.narg(ticket_type_ids)::uuid[])
      )
  AND (
        sqlc.narg(search)::text IS NULL
        OR a.name        ILIKE '%' || sqlc.narg(search)::text || '%'
        OR t.ticket_code ILIKE '%' || sqlc.narg(search)::text || '%'
      )
  AND (
        sqlc.narg(kind)::text IS NULL
        OR (sqlc.narg(kind)::text = 'package' AND a.package_id IS NOT NULL)
        OR (sqlc.narg(kind)::text = 'single'  AND a.package_id IS NULL)
      )
  AND (sqlc.narg(scanned_by)::uuid IS NULL OR t.validated_by = sqlc.narg(scanned_by)::uuid)
  AND (sqlc.narg(validated_from)::timestamptz IS NULL OR t.validated_at >= sqlc.narg(validated_from)::timestamptz)
  AND (sqlc.narg(validated_to)::timestamptz IS NULL OR t.validated_at <= sqlc.narg(validated_to)::timestamptz)
GROUP BY ts.name;

-- name: OrdersRevenueAdmin :one
-- The orders page's revenue card (spec 027 FR-242, SC-028, SC-029).
--
-- MOVED HERE FROM `event/queries/event.sql` ON 2026-09-12, where it was named
-- `EventRevenueSummary` and fed the event detail's card row. FR-241 deleted that
-- row; FR-242 puts the figures on the orders page. The query follows, because
-- `orders` and `order_items` are this domain's tables — the event domain was
-- reaching across a boundary that `architecture_test.go` cannot see, since it
-- forbids Go imports rather than SQL.
--
-- ═════════════════════════════════════════════════════════════════════════════
-- THIS TAKES THE STATUS FILTER. ITS SIBLING `CountOrdersByStatusAdmin` DOES NOT.
--
-- One response, two WHERE clauses, and the asymmetry is the requirement rather
-- than an oversight (FR-242):
--
--   - The COUNTS ignore the status filter, so each card keeps reporting a real
--     number while one of them is selected — that is what makes a card usable as
--     navigation (FR-234).
--   - The REVENUE respects it, because it is a sum of money and a status-blind
--     total would contradict the rows printed underneath it.
--
-- Filtering to PENDING therefore yields 0, correctly: those rows exist and no
-- money has been taken on any of them. `os.name = 'PAID'` below is not
-- redundant with the filter — it is what makes an unfiltered read mean "money
-- actually taken" rather than "the sum of every row".
-- ═════════════════════════════════════════════════════════════════════════════
--
-- ─────────────────────────────────────────────────────────────────────────────
-- BOTH FIGURES EXCLUDE FREE REGISTRATIONS, AND THAT IS A DERIVATION RATHER THAN
-- A STATUS CHECK.
--
-- `PAID` has two origins — a gateway-settled purchase and a free registration —
-- and the second is DERIVED: an order is a registration when it carries an
-- order_items line for a ticket type with is_visible = FALSE. Containment
-- guarantees such a type can never be bought or bundled, so one such line can
-- only have come from the registration path. A card that summed PAID totals
-- would book every giveaway as income.
--
-- The accepted cost, recorded because SCHEMA.md records it: the derivation is
-- not stable over time. Making an invitation ticket type purchasable again
-- retroactively reclassifies every historical order that used it, and both
-- figures move. That is a property of the derivation, not of this query, and no
-- test may assert that a past revenue figure is immutable.
-- ─────────────────────────────────────────────────────────────────────────────
--
-- TWO FIGURES, and the gap between them is the event's fee lines: `gross` is
-- what buyers were charged, `net` what the organiser keeps. One number could not
-- answer both roles — a Super Admin reads the platform's take from the gap, an
-- Admin reads their own from the net.
--
-- The figures come from what each ORDER stored — `total_amount` and `subtotal`,
-- frozen at booking alongside its order_fees lines (migration 0010). Nothing
-- here recomputes from the event's CURRENT fee rows, which may have changed
-- since; recomputing would restate history.
--
-- `NOT EXISTS` rather than the `NOT IN (…)` the event-domain version used: the
-- old shape built a CTE of every registration in the database to exclude a
-- handful, and `NOT IN` over a subquery is the shape that turns silently wrong
-- the day the inner column admits a NULL.
SELECT
    COALESCE(SUM(o.total_amount), 0)::numeric AS gross,
    COALESCE(SUM(o.subtotal), 0)::numeric     AS net,
    COUNT(*)::bigint                          AS settled_orders
FROM orders o
JOIN order_statuses os ON os.id = o.status_id
WHERE os.name = 'PAID'
  AND (sqlc.narg(status)::text IS NULL OR os.name = sqlc.narg(status)::text)
  AND NOT EXISTS (
        SELECT 1 FROM order_items oi
        JOIN ticket_types tt ON tt.id = oi.ticket_type_id
        WHERE oi.order_id = o.id
          AND tt.is_visible = FALSE
      )
  AND (
        sqlc.narg(ticket_type_ids)::uuid[] IS NULL
        OR EXISTS (
            SELECT 1 FROM order_items oi
            WHERE oi.order_id = o.id
              AND oi.ticket_type_id = ANY(sqlc.narg(ticket_type_ids)::uuid[])
        )
      )
  AND (
        sqlc.narg(search)::text IS NULL
        OR o.order_number ILIKE '%' || sqlc.narg(search)::text || '%'
        OR o.buyer_name   ILIKE '%' || sqlc.narg(search)::text || '%'
        OR o.buyer_email  ILIKE '%' || sqlc.narg(search)::text || '%'
      );

-- name: ReissueDefaultHandles :execrows
-- Every DEFAULT handle at one event, re-stamped under a new prefix (spec 029
-- FR-037, FR-038).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- WHAT IT TOUCHES, AND WHAT IT CANNOT.
--
-- A default handle is `{prefix}_{8 digits}` and the digits are the visitor's —
-- so this rewrites the prefix and KEEPS the digits, which is what makes the
-- change invisible to anything that identifies a person. The `~ '_[0-9]{8}$'`
-- predicate is what confines it to default handles; a name a visitor CHOSE
-- lives in `visitor_usernames` and is not in this table at all, so it cannot be
-- reached from here even by mistake.
--
-- The last clause skips rows that already read correctly, so a repeated change
-- to the same prefix writes nothing and reports 0 rather than churning every
-- row at the event.
--
-- It lives in the ORDER domain because `attendees` does: the event domain calls
-- it through an interface, in the same transaction that writes the prefix, so
-- the whole change is all-or-nothing for the event (FR-038).
UPDATE attendees a
   SET username = @prefix::text || '_' || right(a.username, 8)
  FROM ticket_types tt
 WHERE tt.id = a.ticket_type_id
   AND tt.event_id = @event_id
   AND a.username ~ '_[0-9]{8}$'
   AND a.username <> @prefix::text || '_' || right(a.username, 8);
