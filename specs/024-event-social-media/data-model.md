# Data Model: Event Social Media Links

**Feature**: [spec.md](./spec.md) | **Research**: [research.md](./research.md) | **Date**: 2026-08-24

Migration **000018** (`000018_event_social_media.{up,down}.sql`) — the directory currently ends at
000017. `SCHEMA.md` changes in the **same commit** (AGENTS.md).

Table names are the ones the request named. Each takes an existing shape from this schema rather
than inventing a third: the master takes the `genders` shape, the per-event table takes the
`event_activities` shape.

---

## Entity 1 — `master_social_media` (master data)

The shared platform list. Seeded by the migration; **no application write path** in this feature
(FR-006), which is what puts it under Principle VII's service-start rule rather than the commit rule.

| Column | Type | Notes |
|---|---|---|
| `id` | `SMALLINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY` | Seeded ids are **fixed and part of the schema contract** — this is what satisfies FR-003. |
| `name` | `VARCHAR(100) NOT NULL UNIQUE` | FR-004. Display name; **never** the thing anything resolves by. |
| `icon` | `VARCHAR(100) NOT NULL` | Catalog-qualified icon value (see below). |
| `is_active` | `BOOLEAN NOT NULL DEFAULT TRUE` | FR-005. Inert in this feature — nothing writes it. Present so the deferred CRUD needs no schema change. |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | Master shape. |
| `created_by` | `VARCHAR(50) NOT NULL` | `'SYSTEM'` on every seeded row — a reserved literal, not an account (000013:180-182). |
| `updated_at` | `TIMESTAMPTZ` | **Nullable, no default** — master shape differs from the event-child shape here. |
| `updated_by` | `VARCHAR(50)` | NULL on every seeded row, since FR-006 admits no updater. |

### Seeded rows — ids are binding

| id | name | icon |
|---|---|---|
| 1 | WhatsApp | `brand:whatsapp` |
| 2 | Instagram | `brand:instagram` |
| 3 | Twitter/X | `brand:x-twitter` |
| 4 | YouTube | `brand:youtube` |
| 5 | TikTok | `brand:tiktok` |
| 6 | Facebook | `brand:facebook` |
| 7 | LinkedIn | `brand:linkedin` |
| 8 | GitHub | `brand:github` |
| 9 | Other | `lucide:link-2` |

**`id = 1` is WhatsApp, and that is a contract.** FR-020's header override resolves the WhatsApp
platform **by id**, never by `name` — the spec's own edge case requires that a rename must not break
the Help link on every event. This repo already treats seeded ids this way: `SCHEMA.md:87-90` records
`order_statuses.id = 1 = PENDING` as binding, and migration 000013:32-36 assigns ids explicitly
rather than by insertion order for exactly this reason.

**Seeding mechanics** (both required, both easy to miss):

- `GENERATED ALWAYS AS IDENTITY` **rejects an explicit id** in a plain `INSERT` — seeding fixed ids
  requires `INSERT … OVERRIDING SYSTEM VALUE`.
- Then `SELECT setval(pg_get_serial_sequence('master_social_media','id'), (SELECT COALESCE(MAX(id),1) FROM master_social_media));`
  or the identity sequence still sits at 1 and the next insert collides.

### Icon value format

`<catalog>:<key>`, where `catalog` is `lucide` or `brand`.

A **bare key with no prefix means `lucide`**, which is what makes SC-011 true by construction: the
7 existing rows in `event_activities`/`event_guidelines` carry bare lucide keys and keep resolving
with **no data migration**. New rows are written qualified so the intent is explicit.

`lucide:link-2` is verified present in the existing catalog (`icon_keys.txt:1057`), so the "Other"
row renders correctly regardless of how the brand catalog is built.

---

## Entity 2 — `event_social_media` (event-owned child)

One event's presence on one platform.

| Column | Type | Notes |
|---|---|---|
| `id` | `UUID PRIMARY KEY DEFAULT uuid_generate_v4()` | Event-child shape. |
| `event_id` | `UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE` | FR-017 — links never block an event delete and never outlive it. |
| `platform_id` | `SMALLINT NOT NULL REFERENCES master_social_media(id) ON DELETE RESTRICT` | **`SMALLINT`, not `INTEGER`** — the FK type must match the identity type exactly (000013:65). RESTRICT because a platform in use is retired via `is_active`, never deleted. |
| `url` | `TEXT NOT NULL` | FR-015 validates structurally on write. |
| `created_at` | `TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP` | Event-child shape. |
| `updated_at` | `TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP` | Event-child shape. |
| `created_by` | `VARCHAR(50)` | Requested explicitly. **Deviation noted**: the other event-child tables carry no audit-user columns; these are included because the request named them. |
| `updated_by` | `VARCHAR(50)` | As above. |

**Constraints and indexes**

```sql
CONSTRAINT event_social_media_unique_platform UNIQUE (event_id, platform_id)
CREATE INDEX idx_event_social_media_event_id ON event_social_media(event_id);
```

The UNIQUE constraint **is** FR-014's enforcement. It surfaces as pgconn `23505`, which the
repository must map to a domain sentinel via the `isUniqueViolation` idiom
(`admin_repository.go:446-449`) — `content.go` has no such mapping today because content blocks
carry no unique constraint, so this piece is genuinely new.

Add the index to **both** the migration and `SCHEMA.md`'s single `-- INDEXES FOR PERFORMANCE` block.
(`SCHEMA.md` already drifts here — `idx_order_fees_order` exists in 000010 but is missing from the
file. Do not compound it.)

---

## Ordering

The footer renders in the **platform list's own order**, which is `master_social_media.id ASC` — the
seeded order, with "Other" naturally last at id 9. No `position` column is added: the master carries
nine rows that only a migration can change, so a reorderable position would be a column nothing can
write.

---

## Down migration

Drop the child before the parent:

```sql
DROP TABLE IF EXISTS event_social_media;
DROP TABLE IF EXISTS master_social_media;
```

A genuine reverse of the up is binding (ARCHITECTURE.md:81-84). Omit `BEGIN`/`COMMIT` — 000016:9-10
records the current rule that golang-migrate wraps each postgres migration itself.

---

## Test-tier truncation — both lists are hand-maintained

| Table | `e2e/support/db.ts:56` | `internal/testsupport/testsupport.go:56` |
|---|---|---|
| `master_social_media` | **EXCLUDE** | **EXCLUDE** |
| `event_social_media` | list explicitly | list explicitly |

The master is migration-seeded, exactly like `genders` and `order_statuses`, which those files
already exclude. Truncating it would wipe the nine platforms and every event page would silently
lose its marks — and because the API boots once per e2e run and refreshes the master at start, the
resulting failures would look like feature bugs rather than fixture damage.

`event_social_media` is cascaded via `events` anyway, but is listed explicitly rather than left to
work by accident.

---

## Cached surface

Only `master_social_media` is cached. One `Family`, one key, reusing the existing `Master()` scope —
see [research.md](./research.md) D5. The per-event links are **not** cached: they ride on
`GetPublishedEventBySlug`, which is an uncached read, so FR-019 holds with no invalidation code at
all.
