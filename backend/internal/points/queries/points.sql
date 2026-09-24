-- name: GetEventPointSettings :one
-- Seeded complete at event creation and backfilled by migration 000022, so this
-- never legitimately misses. A miss is a bug, not a state to handle.
SELECT event_id, tenant_rule,
       default_booth_award, default_award_limit, default_award_period,
       social_points_per_upload, social_upload_limit,
       leaderboard_from, leaderboard_to
FROM event_point_settings
WHERE event_id = $1;

-- name: LeaderboardWindowState :one
-- Whether points may be earned RIGHT NOW (spec 028 FR-275).
--
-- HALF-OPEN [from, to), and a NULL bound is unlimited on that side -- exactly
-- the predicate SumLedgerByEmail and RankLedgerPage apply to what the ranking
-- COUNTS. Stated a fourth time with the same boundaries, because a refusal that
-- disagreed with the ranking by one boundary would credit an entry the board
-- then ignores, which is the defect this exists to close.
--
-- `now()` IS DELIBERATE, and it is not Go's clock. A ledger entry's time is
-- `visitor_point_ledger.created_at DEFAULT now()`, and now() is constant for a
-- whole transaction. Run as the first statement of the crediting transaction,
-- this evaluates the window at EXACTLY the instant the entry will carry. A check
-- against the API host's clock before BEGIN is a second clock, and it is wrong
-- at precisely the cut-off -- the one moment anybody looks.
SELECT leaderboard_from, leaderboard_to,
       (leaderboard_from IS NOT NULL AND now() <  leaderboard_from)::boolean AS not_yet_open,
       (leaderboard_to   IS NOT NULL AND now() >= leaderboard_to)::boolean   AS closed
FROM event_point_settings
WHERE event_id = $1;

-- name: GetBoothAwardConfig :one
-- Everything the award path needs, with inheritance already applied (FR-070).
--
-- ALL THREE CONTROLS RESOLVE HERE, and resolving them in one place is the
-- point: the management screen and the till must agree about what a booth
-- grants, and two resolutions in two languages are how they stop agreeing.
--
-- `award_limit` is the one that is NOT a COALESCE, and that is deliberate. Its
-- NULL means "not applicable, read the mode": UNLIMITED must come back as NULL
-- even though the event has a number, and INHERIT must come back as the event's
-- number even though the booth's own column is NULL. A COALESCE would collapse
-- those two opposite cases into one.
SELECT b.id,
       b.event_id,
       b.name,
       b.is_active,
       COALESCE(b.award_override, s.default_booth_award) AS award_points,
       -- The limit's THREE RAW PARTS, resolved in Go rather than here.
       --
       -- Not a preference: sqlc cannot type a CASE expression. Uncast it emits
       -- `interface{}`; cast it emits a NON-nullable int32, which destroys the
       -- NULL that means UNLIMITED — the same inference trap that made an
       -- unlimited booth refuse every award after the first, one column over.
       -- Resolving in `resolveLimit` keeps the nullability honest and puts the
       -- rule somewhere a test can reach without a database.
       b.award_limit_mode,
       b.award_limit AS booth_award_limit,
       s.default_award_limit,
       COALESCE(b.award_period, s.default_award_period) AS award_period
FROM booths b
JOIN event_point_settings s ON s.event_id = b.event_id
WHERE b.id = $1;

-- name: CountBoothTicketAwards :one
-- How many times THIS booth has already awarded THIS ticket (FR-097's
-- `already_awarded`), IN THIS PERIOD. Scoped to the period because the number
-- is shown beside the limit and the limit is per period: "1 of 1" without the
-- same scope tells an operator the allowance is spent when today's is untouched.
--
-- Read for display only — never to decide whether another
-- award is permitted, which is ClaimBoothAward's job and the database's alone.
-- Deciding from this number would be the read-then-write the guard exists to
-- replace.
SELECT COALESCE((SELECT awarded_count FROM booth_ticket_awards
                  WHERE booth_id = $1 AND ticket_id = $2 AND period_start = $3), 0)::int AS already_awarded;

-- name: ClaimBoothAward :one
-- The award limit, enforced by the DATABASE (Principle XI). One statement, and
-- its returned row count IS the verdict: no row means the limit is reached.
--
-- No count is read into Go first. A read-then-write would let two concurrent
-- scans of the same ticket both observe "1 of 2 used" and both proceed, which
-- is exactly the farming hole the per-ticket limit exists to close. The shape
-- mirrors event.CheckAndDeductQuota.
--
-- `award_limit` carries the limit: NULL means unlimited, and `IS NULL OR ...`
-- is what lets one statement serve N=1, N>1 and unlimited without branching.
--
-- IT MUST BE sqlc.narg, NOT A BARE $3::int. A bare cast generates a NON-nullable
-- `int32` parameter, which makes the unlimited case unrepresentable in Go — and
-- the nearest available stand-in, 0, silently INVERTS the rule: `0 IS NULL OR
-- awarded_count < 0` is false, so an unlimited booth would refuse every award
-- after the first. The generated signature was exactly that before this was
-- caught. The concurrency test below pins both halves.
--
-- THE RESET COST THIS STATEMENT ONE COLUMN AND NOTHING ELSE (FR-071).
-- `period_start` joins the conflict target, so a new day is a new row and the
-- counter resets because the KEY MOVED. Nothing expires a counter, no scheduled
-- job runs, and the verdict is still the returned row count. LIFETIME uses a
-- sentinel date so it is one row like the rest -- there is deliberately no
-- branch on period kind here, because the caller has already decided which
-- period the award falls in.
INSERT INTO booth_ticket_awards (booth_id, ticket_id, period_start, awarded_count)
VALUES ($1, $2, $3, 1)
ON CONFLICT (booth_id, ticket_id, period_start) DO UPDATE
   SET awarded_count = booth_ticket_awards.awarded_count + 1,
       updated_at = now()
 WHERE sqlc.narg('award_limit')::int IS NULL
    OR booth_ticket_awards.awarded_count < sqlc.narg('award_limit')::int
RETURNING awarded_count;

-- name: CountTicketAwards :one
-- Games played (FR-097), DERIVED rather than stored -- see SCHEMA.md section 28
-- for why a tickets.game_count column would be wrong twice over.
-- Deliberately NOT period-scoped, unlike CountBoothTicketAwards. A visitor who
-- played on three days played three times; only the LIMIT resets, and it resets
-- by the primary key rather than by this sum.
SELECT COALESCE(SUM(awarded_count), 0)::bigint AS games_played
FROM booth_ticket_awards
WHERE ticket_id = $1;

-- name: UpsertVisitorBalance :one
-- The derived convenience, moved by the same delta that is being appended to
-- the ledger, inside the same transaction. It may go NEGATIVE: an admin
-- adjustment is unrestricted, and clamping at zero would break the invariant
-- that this equals the sum of the ledger.
INSERT INTO visitor_point_balances (event_id, email, visitor_name, balance)
VALUES ($1, $2, $3, $4)
ON CONFLICT (event_id, email) DO UPDATE
   SET balance = visitor_point_balances.balance + EXCLUDED.balance,
       visitor_name = COALESCE(EXCLUDED.visitor_name, visitor_point_balances.visitor_name),
       updated_at = now()
RETURNING balance;

-- name: AppendLedgerEntry :one
-- The record. INSERT only -- the table refuses UPDATE and DELETE outright, so
-- there is deliberately no companion statement to this one.
--
-- `created_by` ($9) is NULL exactly for a VISITOR_SUBMISSION, whose author is
-- the visitor it credits; `story_submission_id` ($15) is set for that source
-- alone. visitor_point_ledger_author and _source_scope refuse any other mix
-- (spec 029, Principle XI).
--
-- `reverses_ledger_entry_id` ($14) is set ONLY by a reversal and is NULL on
-- every other path. Its partial unique index is what refuses a second reversal
-- of the same entry, so this INSERT is allowed to fail with 23505 and that
-- failure is the answer -- there is no companion "has this been reversed?"
-- SELECT, on purpose (FR-186, Principle XI).
INSERT INTO visitor_point_ledger (
    event_id, email, ticket_id, source, tenant_id, booth_id,
    delta, balance_after, created_by, transaction_id,
    applied_step_amount, applied_points_per_step, reason,
    reverses_ledger_entry_id, story_submission_id
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
RETURNING id, created_at, balance_after;

-- name: RecordTenantTransaction :one
-- The amount IS stored here, and here alone (FR-090, revised 2026-09-02).
--
-- It is NOT returned by this statement and NOT selected by any other in this
-- file -- notably not by ListEventLedger, which is what the admin's screen
-- reads. Storing a figure nothing reads back is the intent, not an oversight:
-- it is kept for reconciliation and dispute, reachable by an operator with
-- database access rather than by a surface that would then need policing.
INSERT INTO tenant_transactions (event_id, tenant_id, ticket_id, recorded_by, amount, points_awarded)
VALUES ($1, $2, $3, $4, $5, $6)
RETURNING id, created_at;

-- name: ListEventLedger :many
-- The admin's history, newest first. Filters are optional: a NULL argument
-- means "do not filter on this", which keeps one query serving the screen's
-- every combination rather than four near-identical ones.
SELECT l.id, l.email, l.ticket_id, l.source, l.tenant_id, l.booth_id,
       l.delta, l.balance_after, l.created_by, l.reason, l.created_at,
       l.applied_step_amount, l.applied_points_per_step,
       -- NULL for a VISITOR_SUBMISSION, which has no staff author (spec 029):
       -- a LEFT JOIN, or those entries would vanish from the admin's history.
       u.display_name AS created_by_name,
       -- The visitor's display handle, beside the address that keys the
       -- balance (FR-221). COALESCE keeps sqlc typing it NON-nullable, which
       -- is what stops a scan failing on an address with no attendee row.
       COALESCE(h.username, '')::text AS username,
       t.name AS tenant_name,
       b.name AS booth_name,
       -- NO proof id here, and that is a design decision rather than an
       -- omission. A proof is read through a SHORT-LIVED presigned credential
       -- (FR-094), so minting one per row would issue dozens that expire before
       -- anyone clicks. The screen asks for one entry's proof when an admin
       -- opens it -- see ProofsForEntry below.
       --
       -- (It was tried both ways in SQL first: sqlc types a scalar subquery AND
       -- a LEFT JOIN LATERAL column as NON-nullable, so the generated scan
       -- failed on the first booth award, which has no proof at all. Third
       -- occurrence of that inference trap.)
       l.transaction_id
FROM visitor_point_ledger l
LEFT JOIN users u ON u.id = l.created_by
LEFT JOIN LATERAL (
    -- The handle, resolved per address exactly as the leaderboard, the booth
    -- Activity list and the tenant sales list resolve it (FR-169), so one
    -- visitor reads the same on every surface. Correlated on `l.event_id`
    -- rather than a parameter: the row already carries its event.
    -- A CHOSEN name wins over the default handle (spec 029 FR-034); the
    -- default is every visitor's until they choose one.
    SELECT COALESCE(vu.username, a.username) AS username,
           (vu.username IS NOT NULL) AS chosen
      FROM attendees a
      JOIN ticket_types tt ON tt.id = a.ticket_type_id
      JOIN orders o        ON o.id = a.order_id
      LEFT JOIN visitor_usernames vu ON vu.event_id = tt.event_id AND vu.email = lower(a.email)
     WHERE tt.event_id = l.event_id
       AND a.email IS NOT NULL
       AND lower(a.email) = l.email
     ORDER BY o.created_at, a.id
     LIMIT 1
) h ON TRUE
LEFT JOIN tenants t ON t.id = l.tenant_id
LEFT JOIN booths b ON b.id = l.booth_id
WHERE l.event_id = $1
  AND (sqlc.narg('email')::varchar IS NULL OR l.email = sqlc.narg('email')::varchar)
  AND (sqlc.narg('tenant_id')::uuid IS NULL OR l.tenant_id = sqlc.narg('tenant_id')::uuid)
  AND (sqlc.narg('booth_id')::uuid IS NULL OR l.booth_id = sqlc.narg('booth_id')::uuid)
  AND (sqlc.narg('source')::varchar IS NULL OR l.source = sqlc.narg('source')::varchar)
  -- The free-text search (spec 027 FR-174), over this list's own searchable
  -- columns: the visitor's HANDLE and ADDRESS, and nothing else. The screen's
  -- placeholder says exactly that, because a box that silently declines to
  -- match what an admin typed is worse than one that never offered.
  --
  -- Deliberately NOT the tenant or booth name — those have their own exact
  -- filters above, and a substring that also matched them would make "kopi"
  -- mean two different questions at once.
  --
  -- Deliberately NOT the REASON either, which it DID match until 2026-09-10
  -- (FR-221). A reason is prose an admin typed and it appears in no column of
  -- its own; matching it made one box answer two questions. It is still SHOWN,
  -- as the muted second line of the activity cell.
  --
  -- CHANGE THIS AND CountEventLedger TOGETHER. They are two queries with one
  -- predicate, and a disagreement between them is a pager that offers pages the
  -- list cannot serve.
  AND (sqlc.narg('query')::text IS NULL
       OR l.email ILIKE '%' || sqlc.narg('query')::text || '%'
       OR COALESCE(h.username, '') ILIKE '%' || sqlc.narg('query')::text || '%')
ORDER BY l.created_at DESC, l.id DESC
LIMIT sqlc.arg('row_limit')::int OFFSET sqlc.arg('row_offset')::int;

-- name: SumLedgerByEmail :many
-- The rebuild (FR-106) and the reconciliation (FR-138) read the same shape: the
-- ledger is the authority, so a cached total is only ever checked AGAINST this,
-- never the other way round.
-- MAX is cast, and here that is safe where it was not for the award limit: a
-- GROUP BY always has at least one row per group, so the maximum is never NULL
-- and a non-nullable Go type is the honest one.
SELECT email, SUM(delta)::numeric AS total, MAX(created_at)::timestamptz AS last_at
FROM visitor_point_ledger
WHERE event_id = $1
  AND (sqlc.narg('from')::timestamptz IS NULL OR created_at >= sqlc.narg('from')::timestamptz)
  AND (sqlc.narg('to')::timestamptz IS NULL OR created_at < sqlc.narg('to')::timestamptz)
GROUP BY email;

-- name: RankingTotals :many
-- The ranking's PARTICIPANTS and what each stands on (spec 029 FR-008, FR-009,
-- research R26 — Constitution v9.0.0).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- TWO RECORDS, AND ONLY TWO. Points come from the ledger alone. Membership comes
-- from the ledger and from the gate: an email holding a ticket the gate has
-- admitted is on the ranking at zero, with or without an entry — and whenever it
-- was admitted, because the window decides which POINTS count and never who is
-- on the board.
--
-- `last_at` is the tie instant: the last in-window movement, else the EARLIEST
-- admission. MIN ignores NULLs, so it is NULL only when every admission predates
-- `validated_at` (migration 000051) — the caller ranks that after every dated
-- one, and so must the cache.
--
-- NOT `SumLedgerByEmail` with a union bolted on. That query also rebuilds
-- BALANCES, and a balance row for somebody who never scored is invented data.
-- ─────────────────────────────────────────────────────────────────────────────
WITH ledger AS (
    SELECT l.email,
           SUM(l.delta)::numeric          AS total,
           MAX(l.created_at)::timestamptz AS last_at
      FROM visitor_point_ledger l
     WHERE l.event_id = @event_id
       AND (sqlc.narg('from')::timestamptz IS NULL OR l.created_at >= sqlc.narg('from')::timestamptz)
       AND (sqlc.narg('to')::timestamptz   IS NULL OR l.created_at <  sqlc.narg('to')::timestamptz)
     GROUP BY l.email
), admitted AS (
    -- An attendee with no address is not a participant by admission: FR-008
    -- names an EMAIL. Their points still rank under the placeholder key.
    SELECT lower(trim(a.email))  AS email,
           MIN(t.validated_at)   AS admitted_at
      FROM tickets t
      JOIN attendees a     ON a.id = t.attendee_id
      JOIN ticket_types tt ON tt.id = a.ticket_type_id
     WHERE tt.event_id = @event_id
       AND t.status_id = (SELECT id FROM master_ticket_status WHERE name = 'USED')
       AND NULLIF(trim(a.email), '') IS NOT NULL
     GROUP BY lower(trim(a.email))
)
SELECT ledger.email::text             AS email,
       ledger.total::numeric          AS total,
       ledger.last_at::timestamptz    AS last_at
  FROM ledger
UNION ALL
SELECT admitted.email::text           AS email,
       0::numeric                     AS total,
       admitted.admitted_at::timestamptz AS last_at
  FROM admitted
 WHERE NOT EXISTS (SELECT 1 FROM ledger WHERE ledger.email = admitted.email);

-- name: TenantVisitors :many
-- The visitors who earned points at one tenant (spec 027 FR-180).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- IT READS THE LEDGER, NOT `tenant_transactions`, AND THAT IS WHY IT IS SAFE.
--
-- The transaction table is where the AMOUNT lives, and FR-090 forbids any
-- response returning one. This aggregate never touches that table: the visitor's
-- address is on the ledger anyway (the transaction has only a ticket), and the
-- ledger is a POINTS record with no amount column to leak. The rule is kept by
-- construction rather than by remembering to omit a field.
-- ─────────────────────────────────────────────────────────────────────────────
--
-- One row per VISITOR, aggregated over their sales at this tenant — which is
-- what the screen's columns describe. `count(*) OVER ()` rides along so the
-- pager's total and the rows come from one statement.
WITH totals AS (
    SELECT l.email, SUM(l.delta)::numeric AS points
      FROM visitor_point_ledger l
     WHERE l.event_id = @event_id
       AND l.tenant_id = @tenant_id
     GROUP BY l.email
), named AS (
    -- The handle, resolved per address exactly as the leaderboard resolves it
    -- (FR-169), so one visitor reads the same on both screens.
    SELECT t.email, t.points, COALESCE(h.username, '')::text AS username
      FROM totals t
      LEFT JOIN LATERAL (
          -- A CHOSEN name wins over the default handle (spec 029 FR-034); the
          -- default is every visitor's until they choose one.
          SELECT COALESCE(vu.username, a.username) AS username,
                 (vu.username IS NOT NULL) AS chosen
            FROM attendees a
            JOIN ticket_types tt ON tt.id = a.ticket_type_id
            JOIN orders o        ON o.id = a.order_id
            LEFT JOIN visitor_usernames vu ON vu.event_id = tt.event_id AND vu.email = lower(a.email)
           WHERE tt.event_id = @event_id
             AND a.email IS NOT NULL
             AND lower(a.email) = t.email
           ORDER BY o.created_at, a.id
           LIMIT 1
      ) h ON TRUE
)
SELECT email, username, points,
       count(*) OVER ()::bigint AS matched
  FROM named
 WHERE (
        sqlc.narg('query')::text IS NULL
     OR username ILIKE '%' || sqlc.narg('query')::text || '%'
     OR email    ILIKE '%' || sqlc.narg('query')::text || '%'
   )
 ORDER BY points DESC, email ASC
 LIMIT @row_limit::int OFFSET @row_offset::int;

-- name: TenantTransactionsPage :many
-- One tenant's live sales, newest first (spec 027 FR-180).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THIS RETURNS THE AMOUNT, AND IT IS THE ONLY QUERY IN THE SYSTEM THAT MAY.
--
-- `TenantVisitors` above kept FR-090 by CONSTRUCTION: it read the ledger, which
-- has no amount column, so no amount could leak however the DTO was written.
-- This query deliberately gives that up. It reads `tenant_transactions`, where
-- the figure lives, because an admin checking a receipt needs the sale it backs.
--
-- Constitution Principle XI v8.0.0 admits exactly ONE reader and this is it. The
-- protection that remains is the SHAPE of what comes back: one row per SALE,
-- each carrying its own figure, and NO aggregate anywhere -- no SUM, no AVG, no
-- total. Adding one here would make merchant revenue visible, which is the whole
-- of what the principle still forbids. `matched` counts ROWS, not money.
-- ─────────────────────────────────────────────────────────────────────────────
--
-- The visitor comes from the LEDGER entry the sale wrote rather than from the
-- ticket: the entry already resolved the address once, at the till, and reusing
-- it means the two screens cannot disagree about who earned the points.
-- `source = 'TENANT_SALE'` keeps the join to one row -- a void appends an
-- ADMIN_ADJUSTMENT entry, which must never multiply the row it reverses.
--
-- A voided sale is EXCLUDED entirely (FR-184): the list reads as current sales.
WITH sales AS (
    SELECT t.id, t.created_at, t.amount, t.points_awarded,
           -- The LEDGER ENTRY this sale wrote. Carried so a receipt is read
           -- through the existing per-entry proof path (FR-094) rather than
           -- through a second endpoint keyed on the transaction.
           l.id AS entry_id,
           l.email,
           COALESCE(h.username, '')::text AS username,
           EXISTS (
               SELECT 1 FROM uploads up
                WHERE up.type_id = 1 AND up.ref_id = t.id
           ) AS has_receipt
      FROM tenant_transactions t
      JOIN visitor_point_ledger l
        ON l.transaction_id = t.id AND l.source = 'TENANT_SALE'
      LEFT JOIN LATERAL (
          -- The handle, resolved per address exactly as the leaderboard
          -- resolves it (FR-169), so one visitor reads the same on both.
          -- A CHOSEN name wins over the default handle (spec 029 FR-034); the
          -- default is every visitor's until they choose one.
          SELECT COALESCE(vu.username, a.username) AS username,
                 (vu.username IS NOT NULL) AS chosen
            FROM attendees a
            JOIN ticket_types tt ON tt.id = a.ticket_type_id
            JOIN orders o        ON o.id = a.order_id
            LEFT JOIN visitor_usernames vu ON vu.event_id = tt.event_id AND vu.email = lower(a.email)
           WHERE tt.event_id = @event_id
             AND a.email IS NOT NULL
             AND lower(a.email) = l.email
           ORDER BY o.created_at, a.id
           LIMIT 1
      ) h ON TRUE
     WHERE t.event_id = @event_id
       AND t.tenant_id = @tenant_id
       AND t.voided_at IS NULL
)
SELECT id, entry_id, created_at, amount, points_awarded, email, username,
       has_receipt, count(*) OVER ()::bigint AS matched
  FROM sales
 WHERE (
        sqlc.narg('query')::text IS NULL
     OR username ILIKE '%' || sqlc.narg('query')::text || '%'
     OR email    ILIKE '%' || sqlc.narg('query')::text || '%'
   )
 ORDER BY created_at DESC, id
 LIMIT @row_limit::int OFFSET @row_offset::int;

-- name: BoothAwardsPage :many
-- One booth's awards, newest first, ONE ROW PER AWARD (spec 027 FR-186, FR-188).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THE LEDGER IS THE ONLY PLACE THIS CAN COME FROM.
--
-- `booth_ticket_awards` is a COUNTER, not a log: its key is
-- (booth_id, ticket_id, period_start) and five awards in one day are one row
-- with awarded_count = 5. It can enforce the limit and derive games-played; it
-- cannot produce five rows for a table. A booth award writes exactly one ledger
-- entry, and that entry names its booth -- `source_scope` makes booth_id NOT
-- NULL for this source -- so the filter below is the whole of the connection.
--
-- A REVERSED award is excluded, and the anti-join is not an implementation
-- choice. The compensating entry is an ADMIN_ADJUSTMENT, and `source_scope`
-- forces booth_id NULL on that source, so a booth-scoped query sees the award
-- and never its correction. "Find the adjustment at this booth" would match
-- nothing; the pointer on the correction is the only link back (FR-186).
--
-- Carries NO amount and no aggregate: a booth award has no monetary figure at
-- all, and `matched` counts ROWS.
-- ─────────────────────────────────────────────────────────────────────────────
WITH awards AS (
    SELECT l.id, l.created_at, l.delta, l.email,
           COALESCE(h.username, '')::text AS username
      FROM visitor_point_ledger l
      LEFT JOIN LATERAL (
          -- The handle, resolved per address exactly as the leaderboard and the
          -- tenant Overview resolve it (FR-169), so one visitor reads the same
          -- on every screen. It is not a column on the ledger.
          -- A CHOSEN name wins over the default handle (spec 029 FR-034); the
          -- default is every visitor's until they choose one.
          SELECT COALESCE(vu.username, a.username) AS username,
                 (vu.username IS NOT NULL) AS chosen
            FROM attendees a
            JOIN ticket_types tt ON tt.id = a.ticket_type_id
            JOIN orders o        ON o.id = a.order_id
            LEFT JOIN visitor_usernames vu ON vu.event_id = tt.event_id AND vu.email = lower(a.email)
           WHERE tt.event_id = @event_id
             AND a.email IS NOT NULL
             AND lower(a.email) = l.email
           ORDER BY o.created_at, a.id
           LIMIT 1
      ) h ON TRUE
     WHERE l.event_id = @event_id
       AND l.booth_id = @booth_id
       AND l.source = 'BOOTH_AWARD'
       AND NOT EXISTS (
             SELECT 1 FROM visitor_point_ledger r
              WHERE r.reverses_ledger_entry_id = l.id
           )
)
SELECT id, created_at, delta, email, username,
       count(*) OVER ()::bigint AS matched
  FROM awards
 WHERE (
        sqlc.narg('query')::text IS NULL
     OR username ILIKE '%' || sqlc.narg('query')::text || '%'
     OR email    ILIKE '%' || sqlc.narg('query')::text || '%'
   )
 ORDER BY created_at DESC, id
 LIMIT @row_limit::int OFFSET @row_offset::int;

-- name: BoothAwardForReversal :one
-- The one award an admin is reversing (spec 027 FR-186).
--
-- NOT LOCKED, and no "already reversed" flag comes back. That is the difference
-- from `SaleForVoid`: this statement only resolves what the compensating entry
-- needs and proves the award belongs to this booth at this event. Whether it has
-- ALREADY been reversed is decided by the unique index when the correction is
-- inserted, because Principle XI requires the database to settle that and not a
-- read-then-write.
--
-- Scoped by event AND booth, so an entry id from another booth returns no row
-- rather than reversing across a boundary.
SELECT l.id, l.email, l.delta, l.ticket_id
  FROM visitor_point_ledger l
 WHERE l.id = @entry_id
   AND l.event_id = @event_id
   AND l.booth_id = @booth_id
   AND l.source = 'BOOTH_AWARD';

-- name: SaleForVoid :one
-- The one sale an admin is voiding, locked (spec 027 FR-184).
--
-- `FOR UPDATE OF t` because two admins pressing the same button must not both
-- succeed: the second waits, then sees `voided_at` already set and is refused.
-- Without the lock both read NULL and both append a compensating entry, and the
-- visitor loses twice the points the sale ever awarded.
--
-- Returns the row even when already voided, so the caller can tell "this sale
-- is already reversed" from "there is no such sale" -- two different answers an
-- operator needs to be given differently.
SELECT t.id, t.points_awarded, t.ticket_id, l.email,
       (t.voided_at IS NOT NULL)::boolean AS already_voided
  FROM tenant_transactions t
  JOIN visitor_point_ledger l
    ON l.transaction_id = t.id AND l.source = 'TENANT_SALE'
 WHERE t.id = @id
   AND t.event_id = @event_id
   AND t.tenant_id = @tenant_id
   FOR UPDATE OF t;

-- name: MarkTransactionVoided :execrows
-- Stamps the void (spec 027 FR-184).
--
-- `voided_at IS NULL` in the WHERE is the second guard, after the lock above:
-- it makes the double-void refusal a property of the statement rather than of
-- the caller having checked. Zero rows affected means somebody got there first.
UPDATE tenant_transactions
   SET voided_at = now(), voided_by = @voided_by
 WHERE id = @id
   AND event_id = @event_id
   AND tenant_id = @tenant_id
   AND voided_at IS NULL;

-- name: HandlesForEmails :many
-- Every visitor's display handle, for the addresses actually on screen.
--
-- ONE ROW PER ADDRESS. One address at one event has one handle (FR-169), so
-- DISTINCT ON collapses the several attendee rows an address may own; the ORDER
-- BY picks the same winner the backfill and the checkout reconciliation pick,
-- which is what keeps all three agreeing for rows written before migration
-- 000027 collapsed them.
--
-- Batched over the whole page rather than queried per row: a leaderboard of a
-- hundred would otherwise be a hundred round trips to render one screen.
--
-- It reads `attendees` and NOT `visitor_point_balances`, which is deliberate:
-- the leaderboard's sources are the LEDGER (accelerated by the Redis sorted
-- set) and the handle. A withdrawn status feature routed this through the
-- balances table on 2026-09-04; taking it back out is what restores that.
--
-- A CHOSEN name (visitor_usernames, spec 029) wins over the default handle, and
-- `username_chosen` says which one this is, so an admin surface can offer the
-- reset only where there is something to reset (FR-041).
SELECT DISTINCT ON (lower(a.email))
       lower(a.email)::text                             AS email,
       COALESCE(vu.username, a.username, '')::text      AS username,
       (vu.username IS NOT NULL)::boolean               AS username_chosen
  FROM attendees a
  JOIN ticket_types tt ON tt.id = a.ticket_type_id
  JOIN orders o        ON o.id = a.order_id
  LEFT JOIN visitor_usernames vu ON vu.event_id = tt.event_id AND vu.email = lower(a.email)
 WHERE tt.event_id = @event_id
   AND a.email IS NOT NULL
   AND lower(a.email) = ANY(@emails::text[])
 ORDER BY lower(a.email), o.created_at, a.id;

-- name: BalancesForEmails :many
-- Every visitor's BALANCE, for the addresses actually on screen (spec 027
-- FR-223).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- A SEPARATE QUERY, NOT A JOIN ONTO `HandlesForEmails`, AND THAT IS DELIBERATE.
--
-- The comment above that query says it reads `attendees` and NOT
-- `visitor_point_balances`, because a withdrawn status feature routed it through
-- the balances table on 2026-09-04 and taking it back out is what restored the
-- leaderboard's sources to the LEDGER and the HANDLE. Joining a balance onto it
-- would re-establish exactly the coupling that was removed, for a different
-- reason — which is how a boundary erodes.
--
-- So the balance arrives beside the handle rather than inside it. Both are
-- batched over the page, both are bounded lookups rather than aggregates, and
-- `HandlesForEmails` keeps meaning what its comment says it means.
--
-- WHY THE BOARD NEEDS IT AT ALL: the adjustment dialog opens from a row and may
-- not deduct past the visitor's balance (FR-110, amended). The number the screen
-- shows has to be the number the endpoint caps against, or an admin is refused
-- an amount the screen accepted.
--
-- LEFT JOIN semantics by construction: an address with no balance row yields no
-- row here, and the caller reads a missing entry as zero. An inner join that
-- dropped the ROW from the page would be the failure FR-183 keeps naming — a
-- counted page that serves fewer rows than it promised.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT email, balance
  FROM visitor_point_balances
 WHERE event_id = @event_id
   AND email = ANY(@emails::text[]);

-- name: RankLedgerPage :many
-- The leaderboard's searched, paged read (spec 027 FR-171, FR-172, FR-174).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- RANKS ARE GLOBAL. THE PAGE IS A WINDOW ONTO THEM, NOT A RE-RANKING.
--
-- Rank is computed over the WHOLE window before anything is filtered or
-- paginated, so a competitor found by a search reports the position they hold
-- in the event — not their position among the search results. Filtering first
-- and numbering afterwards would make row three of a search read "#3", which is
-- a different and false statement.
-- ─────────────────────────────────────────────────────────────────────────────
--
-- ONE NUMBER, NOT TWO. An earlier draft carried `rank` (ties share it) beside
-- `position` (where the row sits). They are the same number here and always
-- will be: the ordering ends in `email`, which GROUP BY makes unique, so the
-- order is STRICTLY TOTAL and RANK() can never repeat a value. Carrying both
-- would invite a reader to believe there is a case where they differ.
--
-- COUNT(*) OVER () rides along rather than being a second statement: a separate
-- count would see a different set of rows if an award landed between the two,
-- and the pager would then describe a page that was never served.
--
-- PARTICIPANTS, NOT SCORERS (spec 029 FR-008, research R26 — Constitution
-- v9.0.0). `totals` is `RankingTotals` inlined: the ledger's in-window totals plus
-- every admitted email with no in-window entry, on zero at its earliest
-- admission. Inlined rather than shared because sqlc cannot compose queries, and
-- the two MUST stay the same union — the podium reads one and this table the
-- other, and a visitor on the podium but missing from the table's count is the
-- disagreement that would expose it.
WITH ledger AS (
    SELECT l.email,
           SUM(l.delta)::numeric        AS total,
           MAX(l.created_at)::timestamptz AS last_at
      FROM visitor_point_ledger l
     WHERE l.event_id = @event_id
       AND (sqlc.narg('from')::timestamptz IS NULL OR l.created_at >= sqlc.narg('from')::timestamptz)
       AND (sqlc.narg('to')::timestamptz   IS NULL OR l.created_at <  sqlc.narg('to')::timestamptz)
     GROUP BY l.email
), admitted AS (
    SELECT lower(trim(a.email)) AS email,
           MIN(t.validated_at)  AS admitted_at
      FROM tickets t
      JOIN attendees a     ON a.id = t.attendee_id
      JOIN ticket_types tt ON tt.id = a.ticket_type_id
     WHERE tt.event_id = @event_id
       AND t.status_id = (SELECT id FROM master_ticket_status WHERE name = 'USED')
       AND NULLIF(trim(a.email), '') IS NOT NULL
     GROUP BY lower(trim(a.email))
), totals AS (
    SELECT ledger.email, ledger.total, ledger.last_at
      FROM ledger
    UNION ALL
    SELECT admitted.email, 0::numeric, admitted.admitted_at
      FROM admitted
     WHERE NOT EXISTS (SELECT 1 FROM ledger WHERE ledger.email = admitted.email)
), ranked AS (
    -- The ordering IS FR-129's: points descending, then the EARLIER instant
    -- first, then the address so the total order is stable. It must match
    -- sortStandings in Go exactly, or the cached ranking and this one would
    -- disagree about who is second. NULLS LAST: an admission with no recorded
    -- moment ranks after every dated one (FR-009).
    SELECT t.email, t.total, t.last_at,
           ROW_NUMBER() OVER (ORDER BY t.total DESC, t.last_at ASC NULLS LAST, t.email ASC) AS position
      FROM totals t
), named AS (
    -- The handle, resolved per ADDRESS. One address at one event has one handle
    -- (FR-169), so this LATERAL returns the same value whichever ticket it
    -- reaches; the ORDER BY is what makes that true for rows written before
    -- migration 000027 collapsed them.
    SELECT r.*, COALESCE(h.username, '')::text AS username,
           COALESCE(h.chosen, false)::boolean AS username_chosen
      FROM ranked r
      LEFT JOIN LATERAL (
          -- A CHOSEN name wins over the default handle (spec 029 FR-034); the
          -- default is every visitor's until they choose one.
          SELECT COALESCE(vu.username, a.username) AS username,
                 (vu.username IS NOT NULL) AS chosen
            FROM attendees a
            JOIN ticket_types tt ON tt.id = a.ticket_type_id
            JOIN orders o        ON o.id = a.order_id
            LEFT JOIN visitor_usernames vu ON vu.event_id = tt.event_id AND vu.email = lower(a.email)
           WHERE tt.event_id = @event_id
             AND lower(a.email) = r.email
           ORDER BY o.created_at, a.id
           LIMIT 1
      ) h ON TRUE
)
SELECT email, total, last_at, position, username, username_chosen,
       COUNT(*) OVER ()::bigint AS matched
  FROM named
 WHERE position > @skip::int
   AND (
        sqlc.narg('query')::text IS NULL
     OR username ILIKE '%' || sqlc.narg('query')::text || '%'
     OR email    ILIKE '%' || sqlc.narg('query')::text || '%'
   )
 ORDER BY position
 LIMIT @row_limit::int OFFSET @row_offset::int;

-- name: CreateUpload :one
-- The intent row, written when a credential is minted.
--
-- It takes NO event and NO tenant, and that is the point rather than an
-- omission: both are still needed to BUILD the object key, and both live there.
-- Storing them again as columns would be a second copy that the key could
-- contradict, and neither is what makes the row reachable -- ref_id is, and it
-- is deliberately left NULL here.
INSERT INTO uploads (object_key, type_id, created_by, content_type)
VALUES ($1, $2, $3, $4)
RETURNING id, object_key, created_at;

-- name: CreateVisitorUpload :one
-- The intent row for a VISITOR's story proof (spec 029 research R14).
--
-- The same shape as CreateUpload with the uploader named by EMAIL rather than
-- by a staff user: a visitor has no users row, and inventing one would be the
-- attribution lie Principle XI forbids of the ledger. uploads_one_uploader
-- refuses a row naming both or neither.
INSERT INTO uploads (object_key, type_id, uploaded_by_email, content_type)
VALUES (@object_key, @type_id, @uploaded_by_email, @content_type)
RETURNING id, object_key, created_at;

-- name: ClaimUploads :execrows
-- Attaching uploads to whatever justifies them: a sale claiming its proofs. (An
-- admin saving a brand asset claims ONE, through ClaimBrandUpload below.) Until
-- this runs the rows are orphans, invisible to every surface and eligible for
-- the sweeper.
--
-- Scoped by type_id as well as by id. Without it, an id belonging to a brand
-- asset could be claimed by a sale -- the ids are opaque UUIDs and nothing else
-- would notice.
UPDATE uploads
   SET ref_id = $1, file_size_bytes = $2
 WHERE id = ANY($3::uuid[]) AND type_id = $4 AND ref_id IS NULL;

-- name: ClaimBrandUpload :one
-- Attaches ONE uploaded brand file to the event it brands, and says WHICH file
-- that was, so the save can finish -- the file's Cache-Control, the link the
-- console is answered with -- without reading the row back. The guards are
-- ClaimUploads': scoped by type_id, so a proof's id cannot be claimed as a logo,
-- and only while unclaimed. No row back means nothing matched.
UPDATE uploads
   SET ref_id = @ref_id, file_size_bytes = @file_size_bytes
 WHERE id = @id AND type_id = @type_id AND ref_id IS NULL
RETURNING object_key;

-- name: DeleteOrphanUploads :many
-- The sweeper, and it is deliberately TYPE-BLIND: one rule, `ref_id IS NULL`,
-- covers proofs and brand assets alike. A second per-type rule is exactly how
-- one type ends up never swept.
--
-- Returns the keys so the objects themselves can be removed from the store
-- after the rows are gone -- in that order, because a key deleted from the store
-- while its row survives is an upload that silently 404s.
DELETE FROM uploads
 WHERE ref_id IS NULL AND created_at < $1
RETURNING object_key;

-- name: SeedEventPointSettings :exec
-- Every column takes its declared default (FR-074): the configuration is seeded
-- COMPLETE when the event is created, so "no settings row" is a state the
-- application never has to handle and no read needs a NULL check.
--
-- ON CONFLICT DO NOTHING because migration 000022 backfilled every event that
-- already existed. Seeding one twice is not an error worth raising.
INSERT INTO event_point_settings (event_id)
VALUES ($1)
ON CONFLICT (event_id) DO NOTHING;

-- name: SupersedeBrandAsset :many
-- Replacing an event's banner or logo (FR-064).
--
-- Deletes the row this replacement supersedes and returns its key so the object
-- can be removed after the transaction commits. Runs BEFORE the new row is
-- claimed, because `uploads_one_live_brand_asset` would otherwise refuse the
-- claim -- which is the constraint doing its job, not an obstacle to work around.
DELETE FROM uploads
 WHERE type_id = $1 AND ref_id = $2
RETURNING object_key;

-- name: GetUpload :one
-- One upload, for the staff read-back path. Returns the type so the caller can
-- resolve the owning event: for a brand asset ref_id IS the event; for a proof
-- it is reached through the transaction (FR-093, FR-094).
SELECT id, object_key, type_id, ref_id, content_type, file_size_bytes, created_at
FROM uploads
WHERE id = $1;

-- name: GetUploadsFor :many
-- An owner's uploads as a set: a sale's proofs, or an event's brand asset.
SELECT id, object_key, type_id, ref_id, content_type, file_size_bytes, created_at
FROM uploads
WHERE type_id = $1 AND ref_id = $2
ORDER BY created_at;

-- name: ListLegacyUploads :many
-- A page of EVERY upload still under a folder spec 032 replaced, for the one-time
-- move (cmd/objectmove, FR-026). Keyset-paged by id. The folders are a
-- parameter, objectstore.LegacyFolders(), so this and the store agree on them.
--
-- No filter on ref_id or scan_state: the Mover classifies each row in Go, so an
-- unclaimed, rejected or pending row is COUNTED, not silently skipped.
--
-- The owner is resolved from the DATABASE, never parsed out of the key (spec 028
-- FR-094) — and as separate nullable columns rather than one CASE, because sqlc
-- cannot type a CASE (see the note at the top of this file), and the NULL that
-- marks an unresolvable owner must survive to Go. LegacyUpload.Owner() picks by
-- type: ref_id for a banner or logo, the transaction's event and tenant for a
-- tenant proof, the submission's event for a story proof. The type ids are the
-- master_upload_type contract.
SELECT u.id, u.object_key, u.type_id, u.created_at, u.ref_id, u.scan_state,
       tt.event_id  AS tx_event_id,
       tt.tenant_id AS tx_tenant_id,
       ss.event_id  AS story_event_id
FROM uploads u
LEFT JOIN tenant_transactions tt ON u.type_id = 1 AND tt.id = u.ref_id
LEFT JOIN story_submissions  ss ON u.type_id IN (4, 5, 6) AND ss.id = u.ref_id
WHERE split_part(u.object_key, '/', 1) = ANY(@folders::text[])
  AND u.id > @after_id
ORDER BY u.id
LIMIT @row_limit;

-- name: RekeyUpload :execrows
-- Points a moved row at its copy (spec 032 FR-026). Guarded on the OLD key, so two
-- runs, or a row changed in between, cannot both win; and never a row whose
-- verification is pending (1) or rejected (3), whose verdict could otherwise race
-- the move. Sets landed_at, so the copy's store notification cannot enqueue it
-- (MarkUploadLanded).
UPDATE uploads
   SET object_key = @new_key, landed_at = COALESCE(landed_at, now())
 WHERE id = @id AND object_key = @old_key AND scan_state NOT IN (1, 3);

-- name: UploadKeyExists :one
-- Whether any row references this key. The move's phase B removes a legacy object
-- only when this is false — and only in THIS database, which is why that phase is
-- opt-in (a bucket may be shared).
SELECT EXISTS (SELECT 1 FROM uploads WHERE object_key = $1);

-- name: CountLegacyUploads :one
-- Rows still under a replaced folder: the move report's `remaining`. The folders
-- are ListLegacyUploads', passed the same way.
SELECT count(*) FROM uploads
WHERE split_part(object_key, '/', 1) = ANY(@folders::text[]);

-- name: GetBrandAssetsForRefs :many
-- A page of events' live brand assets of ONE kind, for the guest listing (spec 032
-- FR-021a): every card's banner in one read rather than one per card. Served by
-- idx_uploads_type_ref; uploads_one_live_brand_asset guarantees at most one row
-- per (type, ref). Filters exactly as GetUploadsFor does, so the listing and the
-- detail page can never disagree about which file is an event's banner.
SELECT ref_id, object_key
FROM uploads
WHERE type_id = @type_id AND ref_id = ANY(@ref_ids::uuid[]);

-- name: GetBrandAssetsForRef :many
-- ONE event's live brand assets of the given kinds, for its detail page (spec 032
-- FR-021): the logo and the banner in one read rather than one each. Served by
-- idx_uploads_type_ref, and filters exactly as GetUploadsFor does, so the detail
-- page and the listing can never disagree about which file is an event's banner.
SELECT type_id, object_key
FROM uploads
WHERE ref_id = @ref_id AND type_id = ANY(@type_ids::smallint[]);

-- name: EventOfTransaction :one
-- Which event a tenant sale belongs to.
--
-- The proof half of FR-094's scoping. It is a lookup rather than a column read
-- because `uploads` deliberately carries no event_id, and it is a lookup rather
-- than parsing the object key because a key is chosen for unguessability, not
-- as an authorization record -- parsing it would make a naming change a
-- privilege change.
SELECT event_id FROM tenant_transactions WHERE id = $1;

-- name: EventOfStorySubmission :one
-- Which event a story submission belongs to: the story-proof half of the same
-- scoping, resolved through the submission a proof's ref_id names (spec 029).
SELECT event_id FROM story_submissions WHERE id = $1;

-- name: UpdateEventPointSettings :one
-- The admin's point configuration (FR-065 to FR-074).
--
-- Every column is written, not COALESCEd: the settings screen submits the whole
-- configuration, and a partial update here would let a half-filled form silently
-- keep a value the admin believed they had cleared.
--
-- `default_award_limit` is the exception in MEANING though not in mechanism: it
-- is genuinely nullable, and NULL is UNLIMITED rather than "unset". It is passed
-- through sqlc.narg so that null can actually be written.
UPDATE event_point_settings
   SET -- The WHOLE tenant rule, replaced as one value (FR-211). Both modes live
       -- in this document, so there is no partial write to order and no way for
       -- a save to drop the branch the mode does not select.
       tenant_rule              = $2,
       default_booth_award      = $3,
       default_award_limit      = sqlc.narg('default_award_limit')::int,
       default_award_period     = $4,
       -- Configured here, awarded by spec 028 (FR-216).
       social_points_per_upload = $5,
       social_upload_limit      = $6,
       updated_at = now(),
       updated_by = sqlc.arg('updated_by')::uuid
 WHERE event_id = $1
RETURNING event_id, tenant_rule,
          default_booth_award, default_award_limit, default_award_period,
          social_points_per_upload, social_upload_limit;

-- name: TotalsByTenant :many
-- Accumulated points per tenant, for the admin's tenant list (FR-122).
--
-- SUM of the LEDGER, not of a stored per-tenant counter — the ledger is the
-- record and every figure derives from it (Principle XI). And note what is
-- absent: no revenue, no transaction count in currency, no average. There is no
-- amount column to sum (FR-090).
SELECT tenant_id, SUM(delta)::numeric AS total
FROM visitor_point_ledger
WHERE event_id = $1 AND tenant_id IS NOT NULL
GROUP BY tenant_id;

-- name: TotalsByBooth :many
-- Awarded points per booth, for the admin's booth list (FR-124).
SELECT booth_id, SUM(delta)::numeric AS total
FROM visitor_point_ledger
WHERE event_id = $1 AND booth_id IS NOT NULL
GROUP BY booth_id;


-- name: ListBoothAwardConfigs :many
-- Every booth's award configuration for one event, resolved by the same Go
-- function the single-booth read uses.
--
-- It exists so the ADMIN SCREEN and the TILL cannot disagree about what a booth
-- grants. The `auth` domain displays these and does not compute them: it asks
-- this domain through an interface, which is both Principle II in the direction
-- that matters and the reason `auth` no longer reads `event_point_settings` at
-- all.
SELECT b.id,
       b.event_id,
       b.name,
       b.is_active,
       COALESCE(b.award_override, s.default_booth_award) AS award_points,
       b.award_override,
       b.award_limit_mode,
       b.award_limit AS booth_award_limit,
       s.default_award_limit,
       COALESCE(b.award_period, s.default_award_period) AS award_period
FROM booths b
JOIN event_point_settings s ON s.event_id = b.event_id
WHERE b.event_id = $1;


-- name: CountEventLedger :one
-- The same predicate as ListEventLedger, for the pager. Kept beside it so a
-- filter added to one and not the other shows up as a count that disagrees with
-- the rows rather than as silently missing pages.
SELECT count(*)::bigint
FROM visitor_point_ledger l
LEFT JOIN LATERAL (
    -- The handle, resolved per address exactly as the leaderboard, the booth
    -- Activity list and the tenant sales list resolve it (FR-169), so one
    -- visitor reads the same on every surface. Correlated on `l.event_id`
    -- rather than a parameter: the row already carries its event.
    -- A CHOSEN name wins over the default handle (spec 029 FR-034); the
    -- default is every visitor's until they choose one.
    SELECT COALESCE(vu.username, a.username) AS username,
           (vu.username IS NOT NULL) AS chosen
      FROM attendees a
      JOIN ticket_types tt ON tt.id = a.ticket_type_id
      JOIN orders o        ON o.id = a.order_id
      LEFT JOIN visitor_usernames vu ON vu.event_id = tt.event_id AND vu.email = lower(a.email)
     WHERE tt.event_id = l.event_id
       AND a.email IS NOT NULL
       AND lower(a.email) = l.email
     ORDER BY o.created_at, a.id
     LIMIT 1
) h ON TRUE
WHERE l.event_id = $1
  AND (sqlc.narg('email')::varchar IS NULL OR l.email = sqlc.narg('email')::varchar)
  AND (sqlc.narg('tenant_id')::uuid IS NULL OR l.tenant_id = sqlc.narg('tenant_id')::uuid)
  AND (sqlc.narg('booth_id')::uuid IS NULL OR l.booth_id = sqlc.narg('booth_id')::uuid)
  AND (sqlc.narg('source')::varchar IS NULL OR l.source = sqlc.narg('source')::varchar)
  AND (sqlc.narg('query')::text IS NULL
       OR l.email ILIKE '%' || sqlc.narg('query')::text || '%'
       OR COALESCE(h.username, '') ILIKE '%' || sqlc.narg('query')::text || '%');

-- name: BalanceFor :one
-- One visitor's standing at one event, for the adjustment screen.
--
-- Keyed on (event, email): the same address on another event is a different
-- balance and must not be visible here (FR-109).
SELECT balance FROM visitor_point_balances WHERE event_id = $1 AND email = $2;

-- name: ProofsForEntry :many
-- The proofs behind one ledger entry, resolved when an admin opens it.
--
-- Scoped by EVENT in the statement, not by a check the caller remembers: an
-- entry of another event returns no rows, so a presigned credential cannot be
-- minted for a proof the caller has no business seeing (FR-093, FR-094).
SELECT up.id, up.object_key, up.content_type
FROM visitor_point_ledger l
JOIN uploads up ON up.type_id = 1 AND up.ref_id = l.transaction_id
WHERE l.id = $1 AND l.event_id = $2
ORDER BY up.created_at;

-- name: SetLeaderboardWindow :one
-- The leaderboard's duration (FR-126, FR-130).
--
-- Changing it alters NO balance, NO ledger entry and NO award (FR-131): the
-- window decides which entries are COUNTED, and the entries themselves are
-- untouched. That is why this statement writes two columns on one row and
-- nothing else -- there is nothing else it could correctly write.
UPDATE event_point_settings
   SET leaderboard_from = sqlc.narg('leaderboard_from')::timestamptz,
       leaderboard_to   = sqlc.narg('leaderboard_to')::timestamptz,
       updated_at = now(),
       updated_by = sqlc.arg('updated_by')::uuid
 WHERE event_id = sqlc.arg('event_id')::uuid
RETURNING leaderboard_from, leaderboard_to;

-- name: MarkUploadLanded :execrows
-- The store told us an object exists (FR-157). This is the ENQUEUE.
--
-- Keyed on object_key, not id, because that is all a store notification carries
-- -- and it is enough: the key is UNIQUE and server-chosen, so a notification
-- naming a key we never minted matches nothing and changes nothing.
--
-- `scan_state = 0` in the WHERE is what makes it idempotent. A store may deliver
-- the same notification more than once, and MinIO retries a webhook that failed;
-- without this a redelivery would push a row that has already been VERIFIED back
-- into the queue, and it would be scanned forever.
--
-- `landed_at IS NULL` is what keeps the one-time MOVE (spec 032, cmd/objectmove)
-- from enqueueing anything. The move COPIES a file to its new key, and a copy is
-- a creation the store notifies about. A claimed legacy proof that was never
-- verified — notifications were off when it was uploaded, say — is still
-- scan_state 0, and without this the copy's notification would put it through
-- verification for the FIRST time, after the move had deleted the original: a
-- rejection would then delete the only copy there is. The move's rekey sets
-- landed_at, so no moved row ever matches. A normal upload is unaffected: its
-- landed_at and scan_state change together, in this one statement. (The move
-- leaves a proof uploaded within the last day where it is: its notification may
-- still be coming, and once moved it could never land.)
UPDATE uploads
   SET landed_at = $2, file_size_bytes = $3, scan_state = 1
 WHERE object_key = $1 AND scan_state = 0 AND landed_at IS NULL;

-- name: UploadsPendingScan :many
-- The worker's only query, and the whole of the queue.
--
-- Ordered oldest-first so a backlog drains in the order it arrived, and bounded
-- by the caller so a long-running sweep cannot delay its own next tick -- the
-- same shape as the order-expiry sweeper's batch.
SELECT id, object_key, content_type
FROM uploads
WHERE scan_state = 1
ORDER BY landed_at
LIMIT $1;

-- name: MarkUploadScanned :exec
-- The verdict (FR-156). One statement for both outcomes, because they differ
-- only in the state and the reason.
--
-- `scan_failure` is written even for a rejection whose object has since been
-- deleted -- at that point the row is the ONLY remaining evidence that something
-- was uploaded and refused.
UPDATE uploads
   SET scan_state = $2, scanned_at = $3, scan_failure = sqlc.narg('scan_failure')
 WHERE id = $1;

-- name: VisitorWindowTotal :one
-- One visitor's in-window total: the figure their standing card shows and the
-- one the ranking counts them by, so the card and the board cannot disagree
-- (spec 029 FR-023, research R8).
--
-- ONE SUM, NOT A RANK. A visitor outside the Top 20 is never told their number
-- (FR-026), and the cheapest guarantee of that is never computing it — this
-- reads the visitor's own rows through idx_visitor_point_ledger_event_email and
-- nobody else's. Half-open [from, to) like SumLedgerByEmail; a NULL bound is
-- unbounded on that side.
SELECT COALESCE(SUM(delta), 0)::numeric AS total
FROM visitor_point_ledger
WHERE event_id = @event_id
  AND email = @email
  AND (sqlc.narg('from')::timestamptz IS NULL OR created_at >= sqlc.narg('from')::timestamptz)
  AND (sqlc.narg('to')::timestamptz IS NULL OR created_at < sqlc.narg('to')::timestamptz);

-- name: VisitorAllowanceUsed :one
-- How many story submissions a visitor has claimed on one Asia/Jakarta day
-- (spec 029 FR-057). 0 when the day has no row yet — a row only exists once
-- the first claim of the day has been counted.
SELECT COALESCE((SELECT used FROM visitor_story_allowance
                  WHERE event_id = @event_id AND email = @email AND day = @day), 0)::int AS used;

-- name: ClaimStoryAllowance :one
-- One visitor's daily story allowance, claimed ATOMICALLY (spec 029 FR-057, R12).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THE CAP IS THIS STATEMENT. NOTHING READS AND THEN WRITES.
--
-- A story submission is granted on trust (FR-050), so this counter is the only
-- bound on what one visitor can earn from the source — and a cap that can be
-- raced is not a cap (Principle XII). The conditional upsert is the booth
-- award's claim in another costume: it increments only while `used < limit`,
-- and NO ROW RETURNED means the limit is reached, decided by the row lock
-- rather than by whoever read first.
--
-- `day` is the Asia/Jakarta calendar day (PeriodStart), never the server's UTC
-- one: a venue's midnight is the visitor's midnight.
INSERT INTO visitor_story_allowance (event_id, email, day, used)
VALUES (@event_id, @email, @day, 1)
ON CONFLICT (event_id, email, day) DO UPDATE
   SET used = visitor_story_allowance.used + 1,
       updated_at = now()
 WHERE visitor_story_allowance.used < @daily_limit::int
RETURNING used;

-- name: InsertStorySubmission :one
-- The claim itself. `story_link_key` is the normalised duplicate key, NULL when
-- no link was given; `story_submissions_one_per_link` refuses the second claim
-- of one story (FR-062) — the index is the refusal, not a check performed here.
INSERT INTO story_submissions (event_id, email, story_link, story_link_key, points_awarded, jakarta_day)
VALUES (@event_id, @email, sqlc.narg('story_link')::text, sqlc.narg('story_link_key')::text,
        @points_awarded, @jakarta_day)
RETURNING id, submitted_at;

-- name: ClaimStoryUpload :execrows
-- Attaches ONE minted proof to the submission that justifies it (R12 step 6).
--
-- Every clause is a guard, and each refuses something different:
--   - `type_id`       the proof is the ROLE it was minted for, not another;
--   - `ref_id IS NULL` it has not already been claimed by an earlier submission;
--   - `uploaded_by_email` it belongs to THIS visitor, not to somebody else who
--     happened to be uploading at the same moment;
--   - `object_key LIKE` it was minted for THIS event: the key is built as
--     visitor/<event>/<date>/<file> (spec 032 FR-025), and the LEGACY
--     stories/<event>/... is still accepted, because a credential minted by the
--     previous release during a deploy lands there and is claimed moments later.
--     Drop the second clause with the rest of the legacy-folder code, once the
--     move (cmd/objectmove) reports nothing left.
-- A claim that matches nothing returns 0 rows, and the caller refuses the whole
-- submission rather than crediting a claim whose evidence it could not attach.
UPDATE uploads
   SET ref_id = @submission_id, file_size_bytes = sqlc.narg('file_size_bytes')::bigint
 WHERE id = @id
   AND type_id = @type_id
   AND ref_id IS NULL
   AND uploaded_by_email = @uploaded_by_email
   AND (object_key LIKE 'visitor/' || @event_id::text || '/%'
        OR object_key LIKE 'stories/' || @event_id::text || '/%');

-- name: ListStorySubmissions :many
-- Story Management's list (spec 029 FR-064, FR-065, research R16).
--
-- ACTIVE rows only: a deleted submission leaves the list and stays in the
-- ledger, because the correction is a compensating entry rather than an
-- erasure (Principle XI).
--
-- The visitor is named three ways and all three are searchable, because staff
-- looking for one submission have whichever the visitor gave them: the display
-- NAME from the ticket, the display USERNAME the board shows, and the EMAIL.
-- One box, three columns — the ledger list's shape.
--
-- COUNT(*) OVER () rides along rather than being a second statement: a separate
-- count would see a different set of rows if a submission landed between the
-- two, and the pager would describe a page that was never served.
SELECT s.id,
       s.event_id,
       e.name AS event_name,
       s.submitted_at,
       s.email,
       s.story_link,
       s.points_awarded,
       COALESCE(h.username, '') AS username,
       COALESCE(h.visitor_name, '') AS visitor_name,
       COUNT(*) OVER () AS total
  FROM story_submissions s
  JOIN events e ON e.id = s.event_id
  LEFT JOIN LATERAL (
      -- The handle and the ticket name, resolved per address exactly as every
      -- other surface resolves them (FR-169, spec 029 FR-034): a chosen name
      -- wins over the default handle.
      SELECT COALESCE(vu.username, a.username) AS username,
             a.name AS visitor_name
        FROM attendees a
        JOIN ticket_types tt ON tt.id = a.ticket_type_id
        JOIN orders o        ON o.id = a.order_id
        LEFT JOIN visitor_usernames vu ON vu.event_id = tt.event_id AND vu.email = lower(a.email)
       WHERE tt.event_id = s.event_id
         AND a.email IS NOT NULL
         AND lower(a.email) = s.email
       ORDER BY o.created_at, a.id
       LIMIT 1
  ) h ON TRUE
 WHERE s.deleted_at IS NULL
   AND (sqlc.narg('event_id')::uuid IS NULL OR s.event_id = sqlc.narg('event_id')::uuid)
   AND (sqlc.narg('query')::text IS NULL
        OR s.email ILIKE '%' || sqlc.narg('query')::text || '%'
        OR COALESCE(h.username, '') ILIKE '%' || sqlc.narg('query')::text || '%'
        OR COALESCE(h.visitor_name, '') ILIKE '%' || sqlc.narg('query')::text || '%')
 ORDER BY s.submitted_at DESC, s.id DESC
 LIMIT sqlc.arg('row_limit')::int OFFSET sqlc.arg('row_offset')::int;

-- name: StorySubmissionForReversal :one
-- The submission a member of staff is deleting, LOCKED (spec 029 FR-068).
--
-- Locked, unlike the booth award's equivalent, because this statement's answer
-- is also what the UPDATE that follows depends on: two members of staff pressing
-- Delete at the same moment must not both read an active row. Whether the CREDIT
-- has already been reversed is still the unique index's decision, not this
-- read's.
--
-- Scoped by event when an event is given (an Admin's session), so another
-- event's id returns no row rather than reversing across a boundary. A Super
-- Admin passes NULL and may reach any event's submission.
SELECT s.id, s.event_id, s.email, s.points_awarded, l.id AS credit_entry_id
  FROM story_submissions s
  JOIN visitor_point_ledger l ON l.story_submission_id = s.id
 WHERE s.id = @id
   AND s.deleted_at IS NULL
   AND (sqlc.narg('event_id')::uuid IS NULL OR s.event_id = sqlc.narg('event_id')::uuid)
   FOR UPDATE OF s;

-- name: MarkStorySubmissionDeleted :execrows
-- Stamps who removed the submission and when. The row STAYS: Story Management
-- stops listing it, and the ledger keeps both the credit and its reversal.
UPDATE story_submissions
   SET deleted_at = now(), deleted_by = @deleted_by
 WHERE id = @id AND deleted_at IS NULL;

-- name: StorySubmissionProofs :many
-- The three proofs behind one submission, for a staff read (FR-066).
--
-- Scoped by EVENT in the statement when one is given, not by a check the caller
-- remembers: another event's submission returns no rows, so a presigned
-- credential cannot be minted for a proof the caller has no business seeing.
SELECT up.id, up.object_key, up.type_id
  FROM story_submissions s
  JOIN uploads up ON up.ref_id = s.id AND up.type_id IN (4, 5, 6)
 WHERE s.id = @id
   AND (sqlc.narg('event_id')::uuid IS NULL OR s.event_id = sqlc.narg('event_id')::uuid)
 ORDER BY up.type_id;

-- name: UpsertVisitorUsername :one
-- The name a visitor chose (spec 029 FR-034–FR-036).
--
-- ─────────────────────────────────────────────────────────────────────────────
-- THE TWO REFUSALS ARE THE DATABASE'S, AND THAT IS THE DESIGN.
--
-- `visitor_usernames_unique_per_event` decides who holds a name: two visitors
-- saving "Dotmod" and "DOTMOD" in the same instant leave exactly one holder
-- because this statement refuses the second, not because a handler looked
-- first. `visitor_usernames_shape` decides what a name may be, including the
-- rule that it must not END in an underscore and eight digits — the shape of a
-- default name under ANY prefix, which is what keeps a chosen name from ever
-- looking like one a later prefix change failed to follow.
--
-- Both surface as constraint violations the caller maps to its own words.
-- ─────────────────────────────────────────────────────────────────────────────
INSERT INTO visitor_usernames (event_id, email, username)
VALUES (@event_id, @email, @username)
ON CONFLICT (event_id, email) DO UPDATE
   SET username = EXCLUDED.username, set_at = now()
RETURNING username;

-- name: DeleteVisitorUsername :execrows
-- Staff resetting a visitor's chosen name (spec 029 FR-041).
--
-- A DELETE, not an update: the visitor's display name is
-- `COALESCE(chosen, default)`, so removing the chosen row returns them to their
-- own automatic handle — under the CURRENT prefix, and following every prefix
-- change from then on. Writing the default name into this table instead would
-- freeze it, and the next rename would leave exactly one visitor behind.
--
-- It frees the name for somebody else at the same moment, which is the other
-- half of the remedy (FR-036).
DELETE FROM visitor_usernames WHERE event_id = @event_id AND email = @email;

-- name: EventDates :one
-- One event's own span, for the duration editor (spec 029, clarified
-- 2026-09-16): a leaderboard window may not fall outside the event it belongs
-- to.
--
-- Read HERE rather than through the event provider: that interface answers for
-- PUBLISHED events only (the visitor surface's question), and a duration is
-- routinely set on an event that has not been published yet. The `events` join
-- is the same one Story Management's listing already makes.
SELECT start_date, end_date FROM events WHERE id = $1;

-- name: LeaderboardSocialAccount :one
-- The account this event's mission asks visitors to follow (spec 029 FR-080).
--
-- ONE ROW AT MOST, and the database is what guarantees it: a partial unique
-- index on (event_id) WHERE leaderboard. So this needs no ordering to be
-- deterministic — there is nothing to order.
--
-- Read HERE rather than through the event domain for the same reason EventDates
-- is: this is a visitor-surface read on every mission page, and the `events`
-- join beside it is one this file already makes.
SELECT sm.username
  FROM event_social_media sm
 WHERE sm.event_id = $1 AND sm.leaderboard AND sm.username IS NOT NULL;
