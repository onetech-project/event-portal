-- Guest-facing reads -------------------------------------------------------

-- name: ListPublishedEvents :many
SELECT id, name, slug, description, venue, address, start_date, end_date, banner_url, status, scale
FROM events
WHERE status = 'PUBLISHED'
ORDER BY start_date ASC;

-- name: GetPublishedEventBySlug :one
SELECT id, name, slug, description, venue, address, start_date, end_date, banner_url, status, scale
FROM events
WHERE slug = $1 AND status = 'PUBLISHED';

-- name: GetPublishedEventByID :one
-- The same published-only rule, keyed by id: the visitor leaderboard addresses
-- events by id so a custom-slug edit mid-event cannot orphan an open board
-- (spec 029 research R6). A draft answers no row, exactly as by slug.
SELECT id, name, slug, description, venue, address, start_date, end_date, banner_url, status, scale
FROM events
WHERE id = $1 AND status = 'PUBLISHED';

-- name: ListTicketTypesByEventID :many
-- The GUEST list. Registration-only types are excluded here (spec 022 FR-006):
-- they are obtained through /events/:slug/register/:id, never bought, so they must
-- not appear on any purchase surface. Filtered in SQL rather than in the service
-- so there is no per-caller filter to forget — and note the result of this query
-- is what gets cached, so the exclusion is baked into the cached value.
--
-- `AND is_visible` is the whole containment. It reads as the POSITIVE now, where
-- the earlier draft read `AND NOT is_registration_only`; is_visible is that
-- column's negation, so dropping the NOT was the change, not an oversight.
SELECT id, event_id, name, description, price, quota, sales_start, sales_end, event_start, event_end, is_visible
FROM ticket_types
WHERE event_id = $1 AND is_visible
ORDER BY price ASC, name ASC;

-- name: GetTicketTypeByID :one
-- Backs GetTicketTypeForCheckout — the ONE seam booking, checkout, availability and
-- package expansion all resolve a ticket type through. It must NOT filter: the
-- caller needs to SEE is_visible in order to refuse it (spec 022 FR-008).
-- Filtering here would turn an explicit refusal into a "does not exist".
SELECT id, event_id, name, description, price, quota, sales_start, sales_end, event_start, event_end, is_visible
FROM ticket_types
WHERE id = $1;

-- name: ListTicketTypeIDsByEventID :many
SELECT id FROM ticket_types WHERE event_id = $1;

-- The single read behind a package composition's validation, carrying what BOTH
-- of its checks need: the id set for containment, and is_visible plus the name
-- for purchasability (spec 022 FR-007), whose refusal names the offending type.
-- It replaced a list of ids followed by one GetTicketTypeByID PER COMPONENT —
-- an event's ticket types are few and already being listed, so the extra two
-- columns are free where the per-component round trips were not.
-- name: ListTicketTypePurchasabilityByEventID :many
SELECT id, name, is_visible FROM ticket_types WHERE event_id = $1;

-- name: ListTicketTypeNamesByIDs :many
SELECT id, name FROM ticket_types WHERE id = ANY(sqlc.arg(ids)::uuid[]);

-- The inverse of ListTicketTypeIDsByEventID. The payment domain holds quota
-- holds keyed by ticket type and needs the owning events to invalidate their
-- cached lists; `orders` has no event_id column, so this is the resolution path.
-- DISTINCT because an order's holds routinely span several ticket types of the
-- same event.
-- name: ListEventIDsByTicketTypeIDs :many
SELECT DISTINCT event_id FROM ticket_types WHERE id = ANY(sqlc.arg(ids)::uuid[]);

-- name: ListTicketTypeQuotasByIDs :many
-- Remaining quota per ticket type. `quota` is the REMAINING counter (constitution,
-- Critical Data Flow Rules), not the original allocation.
--
-- The payment domain reads this to size the shortfall when a redelivered
-- notification cannot settle an expired order (FR-019c), and to show an operator
-- what an order holds against what is left before they request a resend
-- (FR-022e). It is deliberately NOT the sold-count shown on the ticket-type
-- editor, which counts released orders and so overstates what has been sold.
SELECT id, name, quota FROM ticket_types WHERE id = ANY(sqlc.arg(ids)::uuid[]);

-- Both tables belong to this domain, so the JOIN stays inside the boundary the
-- order domain is not allowed to cross itself.
-- name: ListTicketTypeDisplaysByIDs :many
-- event_start_date/event_end_date are the EVENT's dates; ticket_event_start/
-- ticket_event_end are this ticket type's own admission window (spec 015). Both
-- pairs travel together because the order page names the event AND each line's
-- own day, and they are not interchangeable.
SELECT tt.id, tt.name, tt.description, e.name AS event_name, e.slug AS event_slug,
       e.venue AS event_venue, e.address AS event_address,
       e.start_date AS event_start_date, e.end_date AS event_end_date,
       tt.event_start AS ticket_event_start, tt.event_end AS ticket_event_end
FROM ticket_types tt
JOIN events e ON e.id = tt.event_id
WHERE tt.id = ANY(sqlc.arg(ids)::uuid[]);

-- Quota mutation (EventProvider) -------------------------------------------
-- `quota` is the REMAINING quota (constitution, Critical Data Flow Rules): the live
-- counter checkout decrements and cancel/expire/deny/failure restore. The guarded
-- WHERE makes the deduction atomic under concurrency — zero rows affected means
-- insufficient quota, never a negative value.

-- name: CheckAndDeductQuota :one
UPDATE ticket_types
SET quota = quota - sqlc.arg(qty), updated_at = now()
WHERE id = sqlc.arg(id) AND quota >= sqlc.arg(qty)
RETURNING quota;

-- name: RestoreQuota :one
UPDATE ticket_types
SET quota = quota + sqlc.arg(qty), updated_at = now()
WHERE id = sqlc.arg(id)
RETURNING quota;

-- Admin event CRUD ---------------------------------------------------------

-- name: CountEvents :one
-- Pairs with ListEvents below. The admin event table is paginated (spec 021) and
-- the count runs first, because clamping an out-of-range page to the last one
-- needs the total before the slice is taken.
--
-- KEEP THE TWO WHERE CLAUSES IDENTICAL. A count that narrows differently from
-- the rows produces a pager promising pages that come back empty.
SELECT count(*)
FROM events e
WHERE (sqlc.narg(status)::text IS NULL OR e.status = sqlc.narg(status)::text)
  AND (
        sqlc.narg(search)::text IS NULL
        OR e.name  ILIKE '%' || sqlc.narg(search)::text || '%'
        OR e.venue ILIKE '%' || sqlc.narg(search)::text || '%'
      );

-- name: ListEvents :many
--
-- `username_prefix` is in every full-row list below (migration 000039) and is
-- deliberately NOT mapped into `EventAdminView`. Two reasons, and the second is
-- the one that gets forgotten:
--
--   1. This domain OWNS the column now — it moved here from
--      `event_point_settings` — so its queries returning it is correct, and the
--      value is already in hand when Event Management gains its editor (FR-219).
--   2. sqlc's `omit_unused_structs` emits the shared `Event` model ONLY for
--      queries returning the table's full column list. Drop this column from one
--      of them and that query silently gets a bespoke row struct instead, which
--      breaks `toAdminView`'s single signature. That is exactly what happened
--      when the column was added and these lists were not.
--
-- `id` last makes the ordering total. Events sharing a start_date is the normal
-- case, not an edge one, and without a tiebreaker two OFFSET reads may order
-- them differently — duplicating one onto page 2 and hiding another entirely.
--
-- THE FILTERS (spec 027 FR-240). `status` is matched against the STORED value —
-- DRAFT, PUBLISHED or COMPLETED — never derived from a date: an event whose
-- end_date has passed while its status still reads PUBLISHED is not COMPLETED,
-- and the event list's cards already count the stored status (FR-233).
--
-- `search` matches name or VENUE. Venue is included because an operator running
-- several events at one hall looks for them that way, and it is the only other
-- free-text column on the row that a person would recognise.
--
-- The full column list above is unchanged, deliberately: sqlc's
-- `omit_unused_structs` emits the shared `Event` model only for queries
-- returning every column, and narrowing it here would give this query a bespoke
-- row struct and break `toAdminView`'s single signature.
SELECT id, name, slug, description, venue, address, start_date, end_date, banner_url, status, created_at, updated_at, scale, brand_primary_color, logo_object_key, banner_object_key, username_prefix
FROM events e
WHERE (sqlc.narg(status)::text IS NULL OR e.status = sqlc.narg(status)::text)
  AND (
        sqlc.narg(search)::text IS NULL
        OR e.name  ILIKE '%' || sqlc.narg(search)::text || '%'
        OR e.venue ILIKE '%' || sqlc.narg(search)::text || '%'
      )
ORDER BY start_date DESC, id DESC
LIMIT sqlc.arg(row_limit)::int OFFSET sqlc.arg(row_offset)::int;

-- name: ListEventOptions :many
-- Events as id/name pairs, for the pickers and filter dropdowns that name one.
--
-- ---------------------------------------------------------------------------
-- SEARCHABLE AND PAGEABLE, BUT UNBOUNDED BY DEFAULT.
--
-- This was unpaginated outright, and the reason still holds for its original
-- callers: a filter that could only name the first page of events would be a
-- filter that quietly lies (spec 021 research R6), and the admin order and
-- attendee lists render it into a plain `<select>` that shows what it is given.
--
-- The staff pickers need the opposite (spec 027 FR-208): they load on open and
-- page as the reader scrolls, so they must be able to ask for a slice.
--
-- Both are served by making the arguments OPTIONAL. A NULL `row_limit` returns
-- every event exactly as before — so the callers that must not be truncated are
-- not, and the ones that want a page say so.
-- ---------------------------------------------------------------------------
SELECT id, name
FROM events
WHERE (sqlc.narg('query')::text IS NULL
       OR name ILIKE '%' || sqlc.narg('query')::text || '%')
ORDER BY name, id
LIMIT CASE WHEN sqlc.narg('row_limit')::int IS NULL THEN NULL
           ELSE sqlc.narg('row_limit')::int END
OFFSET COALESCE(sqlc.narg('row_offset')::int, 0);

-- name: GetEventByID :one
SELECT id, name, slug, description, venue, address, start_date, end_date, banner_url, status, created_at, updated_at, scale, brand_primary_color, logo_object_key, banner_object_key, username_prefix
FROM events
WHERE id = $1;

-- name: CreateEvent :one
INSERT INTO events (name, slug, description, venue, address, start_date, end_date, banner_url, status, scale)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
RETURNING id, name, slug, description, venue, address, start_date, end_date, banner_url, status, created_at, updated_at, scale, brand_primary_color, logo_object_key, banner_object_key, username_prefix;

-- name: UpdateEvent :one
UPDATE events
SET name = $2, slug = $3, description = $4, venue = $5, address = $6,
    start_date = $7, end_date = $8, banner_url = $9, status = $10, scale = $11, updated_at = now()
WHERE id = $1
RETURNING id, name, slug, description, venue, address, start_date, end_date, banner_url, status, created_at, updated_at, scale, brand_primary_color, logo_object_key, banner_object_key, username_prefix;

-- name: DeleteTicketTypesByEventID :execrows
DELETE FROM ticket_types WHERE event_id = $1;

-- name: DeleteEvent :execrows
DELETE FROM events WHERE id = $1;

-- Admin ticket-type CRUD ---------------------------------------------------

-- name: ListTicketTypesAdmin :many
-- Admin sees EVERYTHING, including invisible (registration-only) types
-- (spec 022 FR-009). Containment applies to the purchase path, not to
-- administration, so there is deliberately no is_visible filter here.
SELECT id, event_id, name, description, price, quota, sales_start, sales_end, event_start, event_end, is_visible, created_at, updated_at
FROM ticket_types
WHERE event_id = $1
ORDER BY created_at ASC;

-- name: GetTicketTypeAdmin :one
SELECT id, event_id, name, description, price, quota, sales_start, sales_end, event_start, event_end, is_visible, created_at, updated_at
FROM ticket_types
WHERE id = $1;

-- name: CreateTicketType :one
INSERT INTO ticket_types (event_id, name, description, price, quota, sales_start, sales_end, event_start, event_end, is_visible)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
RETURNING id, event_id, name, description, price, quota, sales_start, sales_end, event_start, event_end, is_visible, created_at, updated_at;

-- name: UpdateTicketType :one
-- `quota` is set ABSOLUTELY to the submitted remaining quota; past sales are never
-- re-subtracted here (contracts/api.md, Admin Management).
--
-- This is a FULL REPLACE, and is_visible is replaced with everything else. A
-- caller that omits it SETS it — Go's zero value for the DTO field is false, but
-- an absent JSON key leaves whatever the decoder started with, and either way the
-- submitted value wins over the stored one. Getting this wrong republishes an
-- invitation ticket onto the guest purchase list, usually at price 0 (spec 022
-- FR-004). The admin DTO therefore carries the field on every write, and a
-- round-trip test pins that editing an unrelated field preserves it.
UPDATE ticket_types
SET name = $2, description = $3, price = $4, quota = $5, sales_start = $6, sales_end = $7,
    event_start = $8, event_end = $9, is_visible = $10, updated_at = now()
WHERE id = $1
RETURNING id, event_id, name, description, price, quota, sales_start, sales_end, event_start, event_end, is_visible, created_at, updated_at;

-- name: DeleteTicketType :execrows
DELETE FROM ticket_types WHERE id = $1;

-- Packages (bundle offers) --------------------------------------------------
-- Owned by this domain: a package hangs off an event and joins only to that
-- event's ticket_types, so nothing here crosses a domain boundary.
--
-- There is deliberately no quota column to read or write. Availability is derived
-- at read time from the remaining quota of the constituents reached through
-- package_tickets; a stored figure would be a second source of truth.

-- name: ListPackagesWithAvailabilityByEventID :many
-- The booking-list query. Two queries serve the whole list (this one plus a batched
-- component read), never N+1 across packages.
--
-- available_units = MIN(quota / quantity_per_unit): integer division floors, so a
-- constituent with 5 remaining consumed 2 at a time yields 2 whole sets, not 2.5.
-- MIN because the scarcest constituent governs.
--
-- purchasable folds every gate into one boolean so the client cannot disagree with
-- the server about what is buyable: units > 0, at least one component, EVERY
-- constituent on sale (the binding constraint), ACTIVE, and the package's own window.
--
-- LEFT JOIN, not JOIN: a componentless package must still list to an administrator
-- as broken rather than silently vanish.
WITH component_stats AS (
    SELECT
        pt.package_id,
        MIN(tt.quota / pt.quantity)::int AS available_units,
        (ARRAY_AGG(tt.id ORDER BY (tt.quota / pt.quantity) ASC, tt.id ASC))[1]::uuid
            AS limiting_ticket_type_id,
        BOOL_AND(tt.sales_start <= now() AND tt.sales_end >= now())
            AS all_components_on_sale,
        COUNT(*) AS component_count
    FROM package_tickets pt
    JOIN ticket_types tt ON tt.id = pt.ticket_type_id
    GROUP BY pt.package_id
)
SELECT
    p.id, p.event_id, p.name, p.description, p.price,
    p.sales_start, p.sales_end, p.is_active, p.created_at, p.updated_at,
    COALESCE(cs.available_units, 0)::int AS available_units,
    cs.limiting_ticket_type_id,
    (
        COALESCE(cs.available_units, 0) > 0
        AND COALESCE(cs.component_count, 0) > 0
        AND COALESCE(cs.all_components_on_sale, FALSE)
        AND p.is_active
        AND p.sales_start <= now()
        AND p.sales_end   >= now()
    ) AS purchasable
FROM packages p
LEFT JOIN component_stats cs ON cs.package_id = p.id
WHERE p.event_id = sqlc.arg(event_id)
ORDER BY p.price ASC, p.name ASC;

-- name: GetPackageAvailability :one
-- Single-package form, for the admin availability diagnostic.
--
-- The aggregates are COALESCEd because a componentless package groups over zero
-- rows and would otherwise return NULLs that fail to scan. component_count = 0 is
-- the signal callers read as "no composition, therefore unavailable"; a NIL
-- limiting id means the same.
SELECT
    COALESCE(MIN(tt.quota / pt.quantity), 0)::int AS available_units,
    COALESCE(
        (ARRAY_AGG(tt.id ORDER BY (tt.quota / pt.quantity) ASC, tt.id ASC))[1],
        '00000000-0000-0000-0000-000000000000'::uuid
    )::uuid AS limiting_ticket_type_id,
    COUNT(*)::int AS component_count,
    COALESCE(BOOL_AND(tt.sales_start <= now() AND tt.sales_end >= now()), FALSE)::boolean
        AS all_components_on_sale
FROM package_tickets pt
JOIN ticket_types tt ON tt.id = pt.ticket_type_id
WHERE pt.package_id = sqlc.arg(package_id);

-- name: ListPackageComponentsByPackageIDs :many
-- Batched over the whole list so rendering "what is inside this bundle" stays one
-- query regardless of how many packages an event has.
SELECT pt.package_id, pt.ticket_type_id, pt.quantity AS quantity_per_unit,
       tt.name AS ticket_type_name, tt.price, tt.quota, tt.sales_start, tt.sales_end
FROM package_tickets pt
JOIN ticket_types tt ON tt.id = pt.ticket_type_id
WHERE pt.package_id = ANY(sqlc.arg(package_ids)::uuid[])
ORDER BY pt.package_id, tt.name;

-- name: ListPublishedPackagesByEventSlug :many
-- Guest-facing variant: only ACTIVE packages of a PUBLISHED event.
SELECT p.id
FROM packages p
JOIN events e ON e.id = p.event_id
WHERE e.slug = sqlc.arg(slug) AND e.status = 'PUBLISHED' AND p.is_active;

-- name: GetPackageByID :one
SELECT id, event_id, name, description, price, sales_start, sales_end, is_active,
       created_at, updated_at
FROM packages
WHERE id = $1;

-- name: CreatePackage :one
-- No quota column is written because none exists.
INSERT INTO packages (event_id, name, description, price, sales_start, sales_end, is_active)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id, event_id, name, description, price, sales_start, sales_end, is_active,
          created_at, updated_at;

-- name: UpdatePackage :one
-- event_id is absent on purpose: a package never moves between events, since its
-- composition is bound to that event by the composite foreign keys.
UPDATE packages
SET name = $2, description = $3, price = $4, sales_start = $5, sales_end = $6,
    is_active = $7, updated_at = now()
WHERE id = $1
RETURNING id, event_id, name, description, price, sales_start, sales_end, is_active,
          created_at, updated_at;

-- name: DeletePackage :execrows
DELETE FROM packages WHERE id = $1;

-- name: DeletePackageComponents :execrows
DELETE FROM package_tickets WHERE package_id = $1;

-- name: CreatePackageComponent :one
-- event_id is supplied by the caller and is what the two composite foreign keys
-- both resolve against, making cross-event composition impossible to insert.
INSERT INTO package_tickets (package_id, ticket_type_id, event_id, quantity)
VALUES ($1, $2, $3, $4)
RETURNING id, package_id, ticket_type_id, event_id, quantity, created_at;

-- name: ListPackagesByTicketTypeID :many
-- Drives the ticket-type delete guard: a ticket inside a bundle cannot be deleted
-- until it is removed from that bundle. Returns names so the 400 can say which.
SELECT p.id, p.name
FROM package_tickets pt
JOIN packages p ON p.id = pt.package_id
WHERE pt.ticket_type_id = $1
ORDER BY p.name;

-- name: ListPackagesByTicketTypeIDs :many
-- Batched form used when deleting an event, which must consider every ticket type.
SELECT DISTINCT p.id, p.name
FROM package_tickets pt
JOIN packages p ON p.id = pt.package_id
WHERE pt.ticket_type_id = ANY(sqlc.arg(ids)::uuid[])
ORDER BY p.name;

-- name: CountPackagesByEventID :one
SELECT COUNT(*)::bigint AS total FROM packages WHERE event_id = $1;

-- name: PackageForCheckout :one
-- Server-side truth for a package at checkout: authoritative price, window, status
-- and owning event. Composition is read separately via
-- ListPackageComponentsByPackageIDs so both callers share one query.
SELECT id, event_id, name, price, sales_start, sales_end, is_active
FROM packages
WHERE id = $1;

-- name: ListPackageDisplaysByIDs :many
-- Both tables belong to this domain, so the JOIN stays inside the boundary the
-- order domain is not allowed to cross itself.
--
-- Carries no admission window: a bundle admits on every day its parts admit, and
-- a single collapsed span cannot say that (spec 015 FR-021a). The days come from
-- ListPackageAdmissionStartsByIDs below.
SELECT p.id, p.name, p.description, e.name AS event_name, e.slug AS event_slug,
       e.venue AS event_venue, e.address AS event_address,
       e.start_date AS event_start_date, e.end_date AS event_end_date
FROM packages p
JOIN events e ON e.id = p.event_id
WHERE p.id = ANY(sqlc.arg(ids)::uuid[]);

-- name: ListPackageAdmissionStartsByIDs :many
-- Every distinct day each bundle admits on, one row per (package, start).
--
-- A separate query rather than an array_agg on the display row: aggregates lose
-- their type in this sqlc configuration (MIN() generated interface{} until it was
-- cast), and two plain queries keep every generated field a bare time.Time. Both
-- tables are event-domain, so the join stays inside the boundary.
SELECT DISTINCT pt.package_id, tt.event_start
FROM package_tickets pt
JOIN ticket_types tt ON tt.id = pt.ticket_type_id
WHERE pt.package_id = ANY(sqlc.arg(ids)::uuid[])
ORDER BY pt.package_id, tt.event_start;

-- Spec 008: Terms & Conditions ----------------------------------------------

-- name: GetEventTermsByEventID :one
SELECT id, event_id, content, created_at, updated_at
FROM event_terms
WHERE event_id = $1;

-- name: GetEventTermsByEventSlug :one
-- Guest read: the dialog fetches terms by the event's public identifier.
SELECT t.id, t.event_id, t.content, t.created_at, t.updated_at
FROM event_terms t
JOIN events e ON e.id = t.event_id
WHERE e.slug = $1 AND e.status = 'PUBLISHED';

-- name: UpsertEventTerms :one
-- One live document per event (event_id UNIQUE): an edit overwrites in place.
INSERT INTO event_terms (event_id, content)
VALUES ($1, $2)
ON CONFLICT (event_id) DO UPDATE SET content = EXCLUDED.content, updated_at = now()
RETURNING id, event_id, content, created_at, updated_at;

-- name: EventHasTerms :one
SELECT EXISTS (SELECT 1 FROM event_terms WHERE event_id = $1) AS has_terms;

-- Spec 008: content blocks --------------------------------------------------

-- name: ListEventActivities :many
SELECT id, event_id, title, description, icon, position, created_at, updated_at
FROM event_activities
WHERE event_id = $1
ORDER BY position ASC, created_at ASC;

-- name: CreateEventActivity :one
INSERT INTO event_activities (event_id, title, description, icon, position)
VALUES ($1, $2, $3, $4, $5)
RETURNING id, event_id, title, description, icon, position, created_at, updated_at;

-- name: UpdateEventActivity :execrows
UPDATE event_activities
SET title = $3, description = $4, icon = $5, position = $6, updated_at = now()
WHERE id = $1 AND event_id = $2;

-- name: DeleteEventActivity :execrows
DELETE FROM event_activities WHERE id = $1 AND event_id = $2;

-- name: ListEventGuestStars :many
SELECT id, event_id, name, position, created_at, updated_at
FROM event_guest_stars
WHERE event_id = $1
ORDER BY position ASC, created_at ASC;

-- name: CreateEventGuestStar :one
INSERT INTO event_guest_stars (event_id, name, position)
VALUES ($1, $2, $3)
RETURNING id, event_id, name, position, created_at, updated_at;

-- name: UpdateEventGuestStar :execrows
UPDATE event_guest_stars
SET name = $3, position = $4, updated_at = now()
WHERE id = $1 AND event_id = $2;

-- name: DeleteEventGuestStar :execrows
DELETE FROM event_guest_stars WHERE id = $1 AND event_id = $2;

-- name: ListEventGuidelines :many
SELECT id, event_id, description, icon, position, created_at, updated_at
FROM event_guidelines
WHERE event_id = $1
ORDER BY position ASC, created_at ASC;

-- name: CreateEventGuideline :one
INSERT INTO event_guidelines (event_id, description, icon, position)
VALUES ($1, $2, $3, $4)
RETURNING id, event_id, description, icon, position, created_at, updated_at;

-- name: UpdateEventGuideline :execrows
UPDATE event_guidelines
SET description = $3, icon = $4, position = $5, updated_at = now()
WHERE id = $1 AND event_id = $2;

-- name: DeleteEventGuideline :execrows
DELETE FROM event_guidelines WHERE id = $1 AND event_id = $2;

-- Spec 024: social media.
--
-- The platform master HAS a write path (the admin CRUD below), so its cached
-- surface is invalidated on commit, not at service start. Principle VII's
-- service-start rule applies only while a surface has no writer; the moment one
-- exists its first constraint activates and commit invalidation is mandatory.

-- Every platform, retired ones included, in the master list's own order.
--
-- ONE query, deliberately, serving both projections: the active-only list the
-- authoring dropdown offers is filtered ABOVE the cache in Go. Two cached keys
-- would split the hit rate on a surface read by every event page while making
-- nothing more correct — and the retired rows are exactly what a saved link
-- pointing at a withdrawn platform still needs in order to render (FR-005).
-- name: ListSocialPlatforms :many
SELECT id, name, icon, is_active
FROM master_social_media
ORDER BY id ASC;

-- Guest-facing. NO JOIN to master_social_media on purpose: the platform's name
-- and icon are resolved in Go from the CACHED master list, which is what makes
-- this surface genuinely read on every event page — the grounds on which
-- constitution v6.2.0 admitted it. A join here would leave the cache serving
-- only the admin dropdown, and the admission's own rationale untrue.
-- Ordered by platform id, which is the master list's own order (FR-021).
-- name: ListEventSocialLinks :many
SELECT id, event_id, platform_id, url, username, leaderboard, created_at, updated_at
FROM event_social_media
WHERE event_id = $1
ORDER BY platform_id ASC;

-- name: CreateSocialPlatform :one
INSERT INTO master_social_media (name, icon, created_by)
VALUES ($1, $2, $3)
RETURNING id, name, icon, is_active;

-- name: UpdateSocialPlatform :execrows
UPDATE master_social_media
SET name = $2, icon = $3, updated_by = $4, updated_at = now()
WHERE id = $1;

-- Retirement is a flag, never a DELETE: rows that saved links point at must keep
-- resolving (FR-005), and the FK is ON DELETE RESTRICT precisely so a delete
-- that would orphan live links fails loudly instead of succeeding quietly.
-- name: SetSocialPlatformActive :execrows
UPDATE master_social_media
SET is_active = $2, updated_by = $3, updated_at = now()
WHERE id = $1;

-- name: CreateEventSocialLink :one
INSERT INTO event_social_media (event_id, platform_id, url, username, leaderboard, created_by)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING id, event_id, platform_id, url, username, leaderboard, created_at, updated_at;

-- The `AND event_id = $2` is what turns a link id belonging to ANOTHER event into
-- a 404 rather than a cross-event edit. Dropping it silently creates an IDOR.
-- name: UpdateEventSocialLink :execrows
UPDATE event_social_media
SET platform_id = $3, url = $4, username = $5, leaderboard = $6,
    updated_by = $7, updated_at = now()
WHERE id = $1 AND event_id = $2;

-- name: DeleteEventSocialLink :execrows
DELETE FROM event_social_media WHERE id = $1 AND event_id = $2;

-- name: UpdateEventBrandColor :one
-- The event's brand colour (spec 027 FR-057, FR-058).
--
-- NULL is a real value here and means "the design system's own palette", not
-- "unset" — so an admin clearing the colour writes NULL rather than a sentinel
-- hex that some screen would then have to recognise.
UPDATE events
   SET brand_primary_color = sqlc.narg('brand_primary_color')::varchar,
       updated_at = now()
 WHERE id = $1
RETURNING id, brand_primary_color;

-- name: UpdateEventUsernamePrefix :one
-- The visitor handle prefix (spec 028 FR-037), editable from the event detail's
-- Prefix tab (spec 027 FR-230, closing the gap FR-219 recorded).
--
-- ITS OWN STATEMENT RATHER THAN A COLUMN ON UpdateEvent, deliberately. The
-- event editor saves name, dates, venue and status together; folding the prefix
-- into that form would let a careless save of unrelated fields change every
-- future visitor's display name at this event.
--
-- EVERY DEFAULT HANDLE IS RE-STAMPED WITH IT, in the SAME transaction (spec 029
-- FR-037, FR-038). This statement writes only the column; the caller runs the
-- order domain's `ReissueDefaultHandles` beside it, because `attendees` belongs
-- there.
--
-- That reverses spec 028's rule, which held existing handles fixed on the
-- grounds that "a handle already shown to a visitor must not change under
-- them". What it produced instead was a leaderboard showing two shapes at once,
-- `JAVER_04817263` beside `MANJOR_00918822`, which reads as a fault rather than
-- as a rename. A name the visitor CHOSE is still never touched: it lives in
-- `visitor_usernames`.
--
-- The CHECK on the column is what refuses a prefix containing a space or a
-- quote; it is not decoration, and this statement relies on it rather than
-- re-validating here.
UPDATE events
   SET username_prefix = $2, updated_at = now()
 WHERE id = $1
RETURNING id, username_prefix;

-- name: GetEventUsernamePrefix :one
-- The Prefix tab's read. Its own statement rather than a field on the event
-- payload: `username_prefix` is deliberately NOT in any cached DTO, and adding
-- it to one would attach Principle VII's invalidation duty to a column that
-- has none today (SCHEMA.md says so at the column).
SELECT username_prefix FROM events WHERE id = $1;

-- name: RemainingQuotaForEvents :many
-- Remaining quota per event, for the Super Admin's event table (spec 027
-- FR-232).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- A SEPARATE QUERY RATHER THAN A COLUMN ON ListEvents, and the reason is
-- recorded at that query: sqlc's `omit_unused_structs` emits the shared `Event`
-- model ONLY for queries returning the table's full column list. Adding an
-- aggregate to ListEvents would silently give it a bespoke row struct and break
-- `toAdminView`'s single signature — which has happened before.
-- ─────────────────────────────────────────────────────────────────────────────
--
-- IT SUMS `ticket_types.quota`, WHICH IS REMAINING QUOTA — the live counter
-- checkout decrements, never an original allocation. Any sold figure shown
-- beside it is derived from `order_items` and attributed per order status, and
-- the two MUST NOT be added together: a column headed only "Quota" showing this
-- number will be read as an allocation by everyone who sees it.
--
-- An event with no ticket types is absent from the result rather than returning
-- zero. The caller defaults it, so "no ticket types yet" and "all sold out" stay
-- distinguishable at the layer that can say which.
SELECT event_id, SUM(quota)::bigint AS remaining
  FROM ticket_types
 WHERE event_id = ANY(sqlc.arg(event_ids)::uuid[])
 GROUP BY event_id;

-- name: CountEventsByStatus :many
-- The event table's summary cards (spec 027 FR-233).
--
-- COUNTS THE STORED STATUS, and nothing here derives one from a date. The only
-- values are DRAFT, PUBLISHED and COMPLETED; an event whose `end_date` has
-- passed while its status still reads PUBLISHED is NOT ended, because nobody
-- has marked it so. A date-derived count would quietly disagree with the Status
-- column beside it, and the card is the one people would believe.
SELECT status, COUNT(*)::bigint AS total
  FROM events
 GROUP BY status;
