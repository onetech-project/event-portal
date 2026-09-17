/**
 * Direct database access, used for exactly two things:
 *
 *   1. resetting to a known-empty state before a run, and
 *   2. asserting on state the UI and API deliberately do not expose
 *      (quota counters, email_sent, ticket_code).
 *
 * It is NOT used to fabricate application state. Orders are created by booking
 * through the UI, and payments move by delivering a signed webhook — because a
 * UAT that reaches into the database to set up its own preconditions stops
 * testing the paths it claims to cover.
 */

import pg from "pg";

import { flushCache } from "./api";
import { assertDisposableDatabase, config } from "./env";

const { Pool } = pg;

let pool: pg.Pool | undefined;

export function db(): pg.Pool {
  if (config.remote) {
    // Not a missing feature. The first thing anything here does is TRUNCATE, and
    // a deployment shares its database with data nobody wants back. The uat
    // profile therefore has no connection string at all (support/env.ts), and
    // this refusal makes an accidental import fail loudly at the call rather
    // than quietly at `new URL(undefined)` three frames down.
    throw new Error(
      "support/db.ts is unavailable when E2E_TARGET=uat: the suite has no database access " +
        "to a deployment. Assert through the API instead — see uat/README or support/uat.ts.",
    );
  }

  if (!pool) {
    assertDisposableDatabase(config.databaseURL);
    pool = new Pool({ connectionString: config.databaseURL, max: 4 });
  }
  return pool;
}

export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

/**
 * Empties every application table.
 *
 * `genders` is deliberately absent: it is master data seeded by migration 0012,
 * and the visitor form's gender select would be empty without it. Same for
 * `schema_migrations`, which is golang-migrate's bookkeeping.
 *
 * `master_social_media` is absent for exactly the same reason (spec 024,
 * migration 0018) and MUST STAY ABSENT. Truncating it would delete the nine
 * seeded platforms, and the failure would not look like fixture damage: every
 * event page would simply render no social marks and the Help link would fall
 * back on every event, so the specs asserting FR-020 through FR-023 would fail
 * as though the feature were broken. `RESTART IDENTITY` would compound it by
 * resetting the identity sequence, so re-seeded rows would not even keep the
 * fixed ids the header resolves WhatsApp by.
 *
 * `event_social_media` IS truncated. It is application data, not master data.
 * It is listed explicitly rather than left to CASCADE from `events`, so that a
 * future change to the FK cannot silently start leaking rows between specs.
 *
 * Spec 027 adds `roles`, `permissions` and `role_permissions` to that same
 * must-stay-absent list, and they are the most dangerous omission on it. The
 * authorization middleware FAILS CLOSED, so emptying the permission tree would
 * not produce an obvious fixture error — every authenticated request in the
 * suite would return 403, and 148 specs would fail as though the console were
 * broken. That is exactly the failure mode master_social_media records above,
 * one step worse.
 *
 * `master_upload_type` (spec 027) is exempt for the same reason and is the
 * easiest one to add by mistake, because `uploads` IS truncated and sits right
 * beside it in the statement. Emptying the type table would break every upload
 * with a foreign-key violation on `type_id` — and `RESTART IDENTITY` would also
 * reset its sequence, so the re-seeded ids would no longer be the schema
 * contract application code resolves types by.
 * `master_ticket_status` (spec 027, migration 000026) is exempt for the same
 * reason and is now the easiest to get wrong: `tickets` IS truncated and every
 * row carries a `status_id` foreign key into it. Emptying it would refuse every
 * ticket insert, and `RESTART IDENTITY` would reset the seeded ids the
 * admission gate resolves USED by.
 *
 * Spec 029's three visitor tables — `visitor_usernames`, `story_submissions`,
 * `visitor_story_allowance` — ARE truncated, and listed by name for
 * `event_social_media`'s reason: each would CASCADE from `events` today, and a
 * later change to that foreign key must not start leaking a chosen username or
 * a spent daily allowance from one scenario into the next.
 */
export async function resetDatabase(): Promise<void> {
  await db().query(`
    TRUNCATE tickets, payments, attendees, order_fees, order_items, orders,
             package_tickets, packages, ticket_types, event_social_media,
             uploads, booth_ticket_awards, visitor_point_ledger,
             visitor_point_balances, tenant_transactions, event_point_settings,
             sessions, user_roles, users, tenants, booths,
             visitor_usernames, story_submissions, visitor_story_allowance,
             events, fees
    RESTART IDENTITY CASCADE
  `);
}

/**
 * Seeds the one Super Admin the suite signs in as.
 *
 * TWO rows, and both are required. Migration 000019 replaced `admins` with
 * `users` plus a role assignment, and a user with no ACTIVE assignment resolves
 * to no actor — so an account seeded without one signs in successfully and is
 * then refused by every route it tries, which reads as a broken console rather
 * than an incomplete fixture.
 *
 * Role 5 is Super Admin, whose scope is GLOBAL and which therefore has no
 * event. The CHECK on `user_roles` enforces that pairing, so getting it wrong
 * fails here rather than at first use.
 */
export async function seedAdmin(): Promise<void> {
  // The display name is derived here rather than by split_part() in SQL:
  // reusing $1 in two places lets Postgres deduce two different types for it
  // and refuse the statement outright.
  const displayName = config.admin.email.split("@")[0];

  // ─────────────────────────────────────────────────────────────────────────
  // THE CONFLICT TARGET IS `username`, AND IT HAS TO BE.
  //
  // This said `ON CONFLICT (email)` until spec 027's 2026-09-08 identity change
  // (FR-007). Migration 000033 makes `username` NOT NULL and DROPS
  // `users_email_key` — and `ON CONFLICT` needs a unique index to arbitrate on,
  // so the old form fails outright rather than merely seeding the wrong shape.
  //
  // This runs AFTER migrations, so 000033's backfill cannot reach it: a row
  // inserted here with no username violates NOT NULL immediately. The failure
  // is the one AGENTS.md names — ~18 specs failing at sign-in with
  // "Those sign-in details are incorrect", which reads as a code regression.
  // ─────────────────────────────────────────────────────────────────────────
  const { rows } = await db().query<{ id: string }>(
    `INSERT INTO users (username, email, display_name, password_hash)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (username) DO UPDATE
     SET password_hash = EXCLUDED.password_hash, email = EXCLUDED.email
     RETURNING id`,
    [config.admin.username, config.admin.email, displayName, config.admin.passwordHash],
  );

  await db().query(
    `INSERT INTO user_roles (user_id, role_id, scope_kind)
     VALUES ($1, 5, 'GLOBAL')
     ON CONFLICT DO NOTHING`,
    [rows[0]!.id],
  );
}

// --- Assertions the API does not expose ------------------------------------

export async function quotaOf(ticketTypeId: string): Promise<number> {
  const { rows } = await db().query<{ quota: number }>(
    `SELECT quota FROM ticket_types WHERE id = $1`,
    [ticketTypeId],
  );
  if (rows.length === 0) throw new Error(`no ticket type ${ticketTypeId}`);
  return Number(rows[0].quota);
}

/**
 * Order status lives in a master list since migration 0013: `orders.status_id`
 * references `order_statuses`. Every read here joins rather than assuming the
 * ids, so a reordered master list cannot silently turn PAID into CANCELLED.
 */
export async function orderStatusOf(orderNumber: string): Promise<string> {
  const { rows } = await db().query<{ status: string }>(
    `SELECT s.name AS status
       FROM orders o
       JOIN order_statuses s ON s.id = o.status_id
      WHERE o.order_number = $1`,
    [orderNumber],
  );
  if (rows.length === 0) throw new Error(`no order ${orderNumber}`);
  return rows[0].status;
}

export async function orderRow(orderNumber: string) {
  const { rows } = await db().query(
    `SELECT o.id, o.order_number, s.name AS status, o.email_sent,
            o.buyer_name, o.buyer_email, o.total_amount
       FROM orders o
       JOIN order_statuses s ON s.id = o.status_id
      WHERE o.order_number = $1`,
    [orderNumber],
  );
  if (rows.length === 0) throw new Error(`no order ${orderNumber}`);
  return rows[0];
}

/** One ticket is issued per attendee on PAID; these are what the guest receives. */
export async function ticketCodesFor(orderNumber: string): Promise<string[]> {
  const { rows } = await db().query<{ ticket_code: string }>(
    `SELECT t.ticket_code
       FROM tickets t
       JOIN orders o ON o.id = t.order_id
      WHERE o.order_number = $1
      ORDER BY t.ticket_code`,
    [orderNumber],
  );
  return rows.map((r) => r.ticket_code);
}

/**
 * The ticket codes issued to one holder email, newest first.
 *
 * Free registration answers `{registered: true}` and nothing else — no order
 * number — so a scenario that issues a ticket through it has no handle to read
 * back by. The holder's address is the handle, and it is the one a spec chose.
 *
 * A READ, like everything else in this file.
 */
export async function ticketCodesForEmail(email: string): Promise<string[]> {
  const { rows } = await db().query<{ ticket_code: string }>(
    `SELECT t.ticket_code
       FROM tickets t
       JOIN attendees a ON a.id = t.attendee_id
      WHERE lower(a.email) = lower($1)
      ORDER BY t.created_at DESC, t.ticket_code`,
    [email],
  );
  return rows.map((r) => r.ticket_code);
}

/**
 * The id behind a ticket code. The booth award names a ticket by ID, because the
 * scan that precedes it already returned one and re-sending the code would let
 * the two steps disagree about which ticket is being credited.
 */
export async function ticketIdFor(code: string): Promise<string> {
  const { rows } = await db().query<{ id: string }>(
    `SELECT id FROM tickets WHERE ticket_code = $1`,
    [code],
  );
  if (rows.length === 0) throw new Error(`no ticket with code ${code}`);
  return rows[0].id;
}

/**
 * How many tickets exist for a ticket type, counted through the attendees that
 * carry it. Tickets are issued one per attendee on PAID, so this is the
 * independent check the settled bucket must agree with exactly (spec 025 SC-001).
 *
 * A READ, like everything else in this file. The suite never writes ticket or
 * order state — those writes are what invalidate the cache, so going around the
 * API would make the arrangement lie.
 */
export async function ticketsIssuedFor(ticketTypeId: string): Promise<number> {
  const { rows } = await db().query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM tickets t
       JOIN attendees a ON a.id = t.attendee_id
      WHERE a.ticket_type_id = $1`,
    [ticketTypeId],
  );
  return Number(rows[0].count);
}

export async function attendeeCountFor(orderNumber: string): Promise<number> {
  const { rows } = await db().query<{ count: string }>(
    `SELECT count(*)::text AS count
       FROM attendees a
       JOIN orders o ON o.id = a.order_id
      WHERE o.order_number = $1`,
    [orderNumber],
  );
  return Number(rows[0].count);
}

/**
 * Waits for a condition the API completes asynchronously — ticket issuance and
 * email dispatch run in a non-blocking goroutine after the webhook answers 200,
 * so polling is the honest way to observe them rather than sleeping a guess.
 */
export async function waitFor<T>(
  probe: () => Promise<T>,
  predicate: (value: T) => boolean,
  { timeoutMs = 15_000, intervalMs = 200, what = "condition" } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;

  while (Date.now() < deadline) {
    last = await probe();
    if (predicate(last)) return last;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}; last value: ${JSON.stringify(last)}`);
}

/**
 * ACTIVE | USED | REVOKED — the door's view of a ticket.
 *
 * Resolved through `master_ticket_status` since migration 000026 replaced the
 * VARCHAR with a lookup id. Still returns the NAME: a helper that handed back
 * `2` would make every caller repeat the seeded ids, which are a schema
 * contract stated once in SCHEMA.md.
 */
export async function ticketStatusOf(code: string): Promise<string> {
  const { rows } = await db().query<{ status: string }>(
    `SELECT ms.name AS status
       FROM tickets t
       JOIN master_ticket_status ms ON ms.id = t.status_id
      WHERE t.ticket_code = $1`,
    [code],
  );
  if (rows.length === 0) throw new Error(`no ticket ${code}`);
  return rows[0].status;
}

/**
 * Puts the social platform master back exactly as migration 000018 left it.
 *
 * REQUIRED AFTER ANY SPEC THAT WRITES TO THE MASTER LIST. `master_social_media`
 * is deliberately excluded from resetDatabase() — it is migration-seeded, and
 * truncating it would leave every event page with no marks. The flip side, which
 * spec 024's platform CRUD introduced, is that a created, renamed or retired
 * platform survives into every later spec, and the failure surfaces somewhere
 * else entirely as "expected 9 platforms, got 10".
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE ROWS ARE NOT WHAT THE API READS, SO RESTORING THEM IS HALF THE JOB.
 *
 * The master list is served from cache, and a new link's platform is checked
 * against that CACHED active list (`requireKnownPlatform`). These writes go
 * around the service, so nothing invalidates it: after "a retired platform
 * stops being offered" the table said Instagram was active again while the API
 * went on refusing it — and the refusal surfaced two files later, in
 * story-mission.spec.ts, as `400006 That social platform does not exist or is
 * no longer offered` on a platform the database plainly offers.
 *
 * So the restore ends with the operator flush, through the real route. That
 * route answers 200 with the cache off too, so this holds in both of
 * Principle VII's modes.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function restoreSocialPlatforms(token: string): Promise<void> {
  // Dependent links FIRST. The foreign key is ON DELETE RESTRICT — deliberately,
  // so a platform any event links to cannot be deleted out from under it — which
  // means deleting a test-created platform fails while its link still exists.
  // Any link on a platform above the seeded nine is itself test data.
  await db().query(`DELETE FROM event_social_media WHERE platform_id > 9`);
  await db().query(`DELETE FROM master_social_media WHERE id > 9`);
  await db().query(`
    UPDATE master_social_media AS m SET
      name = v.name, icon = v.icon, is_active = TRUE,
      updated_at = NULL, updated_by = NULL
    FROM (VALUES
      (1::smallint, 'WhatsApp',  'brand:whatsapp'),
      (2::smallint, 'Instagram', 'brand:instagram'),
      (3::smallint, 'Twitter/X', 'brand:x-twitter'),
      (4::smallint, 'YouTube',   'brand:youtube'),
      (5::smallint, 'TikTok',    'brand:tiktok'),
      (6::smallint, 'Facebook',  'brand:facebook'),
      (7::smallint, 'LinkedIn',  'brand:linkedin'),
      (8::smallint, 'GitHub',    'brand:github'),
      (9::smallint, 'Other',     'lucide:link-2')
    ) AS v(id, name, icon)
    WHERE m.id = v.id`);
  await db().query(`SELECT setval(pg_get_serial_sequence('master_social_media','id'), 9)`);

  const flushed = await flushCache(token);
  if (flushed.status !== 200) {
    throw new Error(
      `restoring the platform master: cache flush failed with ${flushed.status}: ${JSON.stringify(flushed.data)}`,
    );
  }
}

/**
 * Holds every read of `events` until the returned function is called.
 *
 * Not fabricated state — nothing is written, and the transaction rolls back. It
 * is the one precondition a streamed shell exists for, made deterministic: the
 * data is not there yet.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why throttling the browser was not enough.
 *
 * Whether a shell is SENT is decided on the server, before a byte reaches the
 * browser. Next.js starts the server-component render, yields one task, and
 * renders HTML from whatever has arrived by then; a layout whose fetch has
 * already resolved is inlined, and its fallback is never emitted at all. The
 * public event read is uncached and answers in 2-4ms on loopback, so it
 * usually lost that race and occasionally won it — measured 2026-09-17: 1 in 25
 * in isolation, and a failure in a full run, as a 90-second wait for a shell
 * the document did not contain. Throttling the download only slows delivery of
 * whichever document the server already chose.
 *
 * ACCESS EXCLUSIVE is the one table lock a plain SELECT waits on. It holds for
 * the API as it would for any client, with the cache on or off — the detail
 * read has no cache entry.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export async function holdEventReads(): Promise<() => Promise<void>> {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE events IN ACCESS EXCLUSIVE MODE");
  } catch (error) {
    client.release();
    throw error;
  }

  return async () => {
    try {
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  };
}
