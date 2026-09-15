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
-- `reverses_ledger_entry_id` ($14) is set ONLY by a reversal and is NULL on
-- every other path. Its partial unique index is what refuses a second reversal
-- of the same entry, so this INSERT is allowed to fail with 23505 and that
-- failure is the answer -- there is no companion "has this been reversed?"
-- SELECT, on purpose (FR-186, Principle XI).
INSERT INTO visitor_point_ledger (
    event_id, email, ticket_id, source, tenant_id, booth_id,
    delta, balance_after, created_by, transaction_id,
    applied_step_amount, applied_points_per_step, reason,
    reverses_ledger_entry_id
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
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
JOIN users u ON u.id = l.created_by
LEFT JOIN LATERAL (
    -- The handle, resolved per address exactly as the leaderboard, the booth
    -- Activity list and the tenant sales list resolve it (FR-169), so one
    -- visitor reads the same on every surface. Correlated on `l.event_id`
    -- rather than a parameter: the row already carries its event.
    SELECT a.username
      FROM attendees a
      JOIN ticket_types tt ON tt.id = a.ticket_type_id
      JOIN orders o        ON o.id = a.order_id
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
          SELECT a.username
            FROM attendees a
            JOIN ticket_types tt ON tt.id = a.ticket_type_id
            JOIN orders o        ON o.id = a.order_id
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
          SELECT a.username
            FROM attendees a
            JOIN ticket_types tt ON tt.id = a.ticket_type_id
            JOIN orders o        ON o.id = a.order_id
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
          SELECT a.username
            FROM attendees a
            JOIN ticket_types tt ON tt.id = a.ticket_type_id
            JOIN orders o        ON o.id = a.order_id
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
SELECT DISTINCT ON (lower(a.email))
       lower(a.email)::text           AS email,
       COALESCE(a.username, '')::text AS username
  FROM attendees a
  JOIN ticket_types tt ON tt.id = a.ticket_type_id
  JOIN orders o        ON o.id = a.order_id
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
WITH totals AS (
    SELECT l.email,
           SUM(l.delta)::numeric        AS total,
           MAX(l.created_at)::timestamptz AS last_at
      FROM visitor_point_ledger l
     WHERE l.event_id = @event_id
       AND (sqlc.narg('from')::timestamptz IS NULL OR l.created_at >= sqlc.narg('from')::timestamptz)
       AND (sqlc.narg('to')::timestamptz   IS NULL OR l.created_at <  sqlc.narg('to')::timestamptz)
     GROUP BY l.email
), ranked AS (
    -- The ordering IS FR-129's: points descending, then the EARLIER instant
    -- first, then the address so the total order is stable. It must match
    -- sortStandings in Go exactly, or the cached ranking and this one would
    -- disagree about who is second.
    SELECT t.email, t.total, t.last_at,
           ROW_NUMBER() OVER (ORDER BY t.total DESC, t.last_at ASC, t.email ASC) AS position
      FROM totals t
), named AS (
    -- The handle, resolved per ADDRESS. One address at one event has one handle
    -- (FR-169), so this LATERAL returns the same value whichever ticket it
    -- reaches; the ORDER BY is what makes that true for rows written before
    -- migration 000027 collapsed them.
    SELECT r.*, COALESCE(h.username, '')::text AS username
      FROM ranked r
      LEFT JOIN LATERAL (
          SELECT a.username
            FROM attendees a
            JOIN ticket_types tt ON tt.id = a.ticket_type_id
            JOIN orders o        ON o.id = a.order_id
           WHERE tt.event_id = @event_id
             AND lower(a.email) = r.email
           ORDER BY o.created_at, a.id
           LIMIT 1
      ) h ON TRUE
)
SELECT email, total, last_at, position, username,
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

-- name: ClaimUploads :execrows
-- Attaching uploads to whatever justifies them: a sale claiming its proofs, an
-- admin saving a brand asset. Until this runs the rows are orphans, invisible to
-- every surface and eligible for the sweeper.
--
-- Scoped by type_id as well as by id. Without it, an id belonging to a brand
-- asset could be claimed by a sale -- the ids are opaque UUIDs and nothing else
-- would notice.
UPDATE uploads
   SET ref_id = $1, file_size_bytes = $2
 WHERE id = ANY($3::uuid[]) AND type_id = $4 AND ref_id IS NULL;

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

-- name: EventOfTransaction :one
-- Which event a tenant sale belongs to.
--
-- The proof half of FR-094's scoping. It is a lookup rather than a column read
-- because `uploads` deliberately carries no event_id, and it is a lookup rather
-- than parsing the object key because a key is chosen for unguessability, not
-- as an authorization record -- parsing it would make a naming change a
-- privilege change.
SELECT event_id FROM tenant_transactions WHERE id = $1;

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
    SELECT a.username
      FROM attendees a
      JOIN ticket_types tt ON tt.id = a.ticket_type_id
      JOIN orders o        ON o.id = a.order_id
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
UPDATE uploads
   SET landed_at = $2, file_size_bytes = $3, scan_state = 1
 WHERE object_key = $1 AND scan_state = 0;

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
