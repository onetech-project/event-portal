-- Tenant and booth management (spec 027 FR-121, FR-123).
--
-- EVERY statement here is scoped by event_id, and it is a WHERE clause rather
-- than a caller's promise. An admin is confined to their own event (FR-044), and
-- naming another event's organisation must be refused (FR-030) — so an id alone
-- is never enough to address a row, and there is deliberately no `WHERE id = $1`
-- statement in this file for anything an admin can reach.

-- name: ListTenants :many
-- The event's tenants, with the staff count each management screen shows.
--
-- It returns NO monetary figure, and none exists to return: FR-122's "points
-- only" is a storage guarantee, not a projection choice (FR-090).
--
-- SEARCHED AND PAGED BY THE SERVER (spec 027 FR-174). `query` is a
-- case-insensitive substring over this list's OWN searchable columns — a
-- tenant is found by name or by code, which is what an operator has in front of
-- them. `count(*) OVER ()` rides along so the pager's total and the rows come
-- from one statement and cannot describe different sets.
SELECT t.id, t.event_id, t.name, t.code, t.is_active, t.created_at,
       (SELECT count(*) FROM user_roles ur
         WHERE ur.tenant_id = t.id AND ur.revoked_at IS NULL)::bigint AS staff_count,
       count(*) OVER ()::bigint AS matched
FROM tenants t
WHERE t.event_id = $1
  AND (sqlc.narg('query')::text IS NULL
       OR t.name ILIKE '%' || sqlc.narg('query')::text || '%'
       OR t.code ILIKE '%' || sqlc.narg('query')::text || '%')
  -- The STATUS filter (spec 027 FR-183), applied HERE and not after paging.
  --
  -- `count(*) OVER ()` above counts the rows this WHERE admits, so filtering in
  -- SQL keeps the pager's total describing the same set as the rows. Dropping
  -- inactive rows from a page the server had already counted would leave the
  -- pager promising a total it never returned, and page two short.
  --
  -- NULL means ALL, which is the default: filtering narrows from everything.
  -- An "active only" default would make a tenant vanish from the page an admin
  -- lands on the moment it is deactivated.
  AND (sqlc.narg('is_active')::boolean IS NULL
       OR t.is_active = sqlc.narg('is_active')::boolean)
ORDER BY t.name
LIMIT sqlc.arg('row_limit')::int OFFSET sqlc.arg('row_offset')::int;

-- name: GetTenant :one
-- Addressed by (id, event_id), never by id alone. A tenant belonging to another
-- event returns no row, which the caller reports identically to a tenant that
-- does not exist — distinguishing them would make the refusal an existence
-- oracle (FR-030).
SELECT id, event_id, name, code, is_active, created_at
FROM tenants
WHERE id = $1 AND event_id = $2;

-- name: CreateTenant :one
INSERT INTO tenants (event_id, name, code, created_by)
VALUES ($1, $2, $3, $4)
RETURNING id, event_id, name, code, is_active, created_at;

-- name: UpdateTenant :one
-- Partial update: a NULL argument leaves the column alone, so one statement
-- serves rename, re-code and deactivate without three near-identical siblings
-- that could drift on the event scope.
UPDATE tenants
   SET name      = COALESCE(sqlc.narg('name')::varchar, name),
       code      = COALESCE(sqlc.narg('code')::varchar, code),
       is_active = COALESCE(sqlc.narg('is_active')::boolean, is_active),
       updated_at = now(),
       updated_by = sqlc.arg('updated_by')::uuid
 WHERE id = sqlc.arg('id')::uuid AND event_id = sqlc.arg('event_id')::uuid
RETURNING id, event_id, name, code, is_active, created_at;

-- name: ListBooths :many
-- The event's booths, IDENTITY ONLY.
--
-- No award columns and no join to `event_point_settings`. An earlier version
-- resolved the award here, which meant this domain read a table the `points`
-- domain owns AND stated the inheritance rule a second time — and the failure
-- when two statements of one rule drift is a management screen confidently
-- showing an award the booth does not grant.
--
-- The award configuration now comes from `points` through an injected
-- interface, the same way the point totals do. That is Principle II in the
-- direction that matters, and it is why nothing in this file mentions points
-- configuration any more.
--
-- Searched and paged like the tenant list above (FR-174): name or code, the two
-- things an operator can read off a booth.
SELECT b.id, b.event_id, b.name, b.code, b.is_active, b.created_at,
       (SELECT count(*) FROM user_roles ur
         WHERE ur.booth_id = b.id AND ur.revoked_at IS NULL)::bigint AS staff_count,
       count(*) OVER ()::bigint AS matched
FROM booths b
WHERE b.event_id = $1
  AND (sqlc.narg('query')::text IS NULL
       OR b.name ILIKE '%' || sqlc.narg('query')::text || '%'
       OR b.code ILIKE '%' || sqlc.narg('query')::text || '%')
  -- The STATUS filter (spec 027 FR-188), on the same terms as the tenant list
  -- above and for the same reason: `count(*) OVER ()` counts what this WHERE
  -- admits, so filtering here keeps the pager's total and the rows describing
  -- one set. NULL means ALL, and ALL is the default.
  AND (sqlc.narg('is_active')::boolean IS NULL
       OR b.is_active = sqlc.narg('is_active')::boolean)
ORDER BY b.name
LIMIT sqlc.arg('row_limit')::int OFFSET sqlc.arg('row_offset')::int;

-- name: GetBooth :one
SELECT b.id, b.event_id, b.name, b.code, b.is_active, b.created_at
FROM booths b
WHERE b.id = $1 AND b.event_id = $2;

-- name: CreateBooth :one
-- A new booth INHERITS by default (FR-070). Nothing is copied from the event
-- configuration at creation any more: inheritance is read at award time, so a
-- later event-level change reaches this booth instead of leaving it frozen at
-- whatever the default happened to be the day it was made.
INSERT INTO booths (event_id, name, code, award_override, award_limit_mode, award_limit, award_period, created_by)
VALUES ($1, $2, $3,
        sqlc.narg('award_override')::numeric,
        $4,
        sqlc.narg('award_limit')::int,
        sqlc.narg('award_period')::varchar,
        $5)
RETURNING id, event_id, name, code, is_active, created_at;

-- name: UpdateBooth :one
-- Partial, like UpdateTenant — with one deliberate asymmetry per override.
--
-- `award_override` and `award_period` are NULLABLE COLUMNS whose NULL is
-- MEANINGFUL: it means inherit the event's value. A COALESCE partial update
-- cannot express "set this back to NULL", so each carries a companion boolean
-- saying whether the caller means to write it. Without that, a booth could
-- never be returned to inheriting.
--
-- `award_limit_mode` needs no such flag: it is NOT NULL, so "not supplied" and
-- "set to null" cannot be confused. That is the second dividend of naming the
-- state rather than overloading a NULL.
UPDATE booths
   SET name             = COALESCE(sqlc.narg('name')::varchar, name),
       code             = COALESCE(sqlc.narg('code')::varchar, code),
       is_active        = COALESCE(sqlc.narg('is_active')::boolean, is_active),
       award_override   = CASE WHEN sqlc.arg('set_award_override')::boolean
                               THEN sqlc.narg('award_override')::numeric ELSE award_override END,
       award_limit_mode = COALESCE(sqlc.narg('award_limit_mode')::varchar, award_limit_mode),
       award_limit      = CASE WHEN sqlc.arg('set_award_limit')::boolean
                               THEN sqlc.narg('award_limit')::int ELSE award_limit END,
       award_period     = CASE WHEN sqlc.arg('set_award_period')::boolean
                               THEN sqlc.narg('award_period')::varchar ELSE award_period END,
       updated_at = now(),
       updated_by = sqlc.arg('updated_by')::uuid
 WHERE id = sqlc.arg('id')::uuid AND event_id = sqlc.arg('event_id')::uuid
RETURNING id, event_id, name, code, is_active, created_at;

-- name: ListTenantOptions :many
-- The tenants a picker or a filter offers (spec 027 FR-198, FR-203).
--
-- ---------------------------------------------------------------------------
-- SEPARATE FROM ListTenants, DELIBERATELY.
--
-- That one is the management screen's: it carries a staff count and pairs with a
-- points total per row. A picker needs an id and a name, and computing the rest
-- to render a dropdown is work nobody reads.
--
-- `event_id` is OPTIONAL here and REQUIRED there. A Super Admin's tenant FILTER
-- searches across every event and the event filter narrows it (FR-203); their
-- placement picker is scoped by the event chosen first (FR-199), but that
-- requirement belongs to the write, which `POST /super-admin/users` enforces.
-- ---------------------------------------------------------------------------
SELECT t.id, t.name, t.code, e.name AS event_name
FROM tenants t
JOIN events e ON e.id = t.event_id
WHERE (sqlc.narg('event_id')::uuid IS NULL OR t.event_id = sqlc.narg('event_id')::uuid)
  AND t.is_active = TRUE
  AND (sqlc.narg('query')::text IS NULL
       OR t.name ILIKE '%' || sqlc.narg('query')::text || '%'
       OR t.code ILIKE '%' || sqlc.narg('query')::text || '%')
ORDER BY e.name, t.name
-- OFFSET, so the picker can fetch the NEXT page as the reader scrolls (FR-208).
-- The ORDER BY is total — event then tenant, both non-null — so a row cannot
-- drift between pages and appear twice or not at all.
LIMIT sqlc.arg('row_limit')::int
OFFSET COALESCE(sqlc.narg('row_offset')::int, 0);

-- name: ListBoothOptions :many
-- The booths a picker or a filter offers. See ListTenantOptions for why this is
-- separate from ListBooths and why `event_id` is optional.
SELECT b.id, b.name, b.code, e.name AS event_name
FROM booths b
JOIN events e ON e.id = b.event_id
WHERE (sqlc.narg('event_id')::uuid IS NULL OR b.event_id = sqlc.narg('event_id')::uuid)
  AND b.is_active = TRUE
  AND (sqlc.narg('query')::text IS NULL
       OR b.name ILIKE '%' || sqlc.narg('query')::text || '%'
       OR b.code ILIKE '%' || sqlc.narg('query')::text || '%')
ORDER BY e.name, b.name
-- OFFSET, for the same reason and with the same total ordering as the tenants
-- above (FR-208).
LIMIT sqlc.arg('row_limit')::int
OFFSET COALESCE(sqlc.narg('row_offset')::int, 0);
