# Quickstart: Validating Event Social Media Links

**Feature**: [spec.md](./spec.md) | **Plan**: [plan.md](./plan.md) | **Date**: 2026-08-24

How to prove this feature works. Contracts and schema are not repeated here — see
[contracts/](./contracts/) and [data-model.md](./data-model.md).

## Prerequisites

The runner does not own the infrastructure. Bring it up first — Mailpit is not optional, the
delivery specs read real messages off it:

```bash
REDIS_PORT=6380 docker compose up -d postgres redis mailpit
docker compose run --rm migrate up      # applies 000018
```

## Gate 0 — the constitution amendment must have landed

This is the **first** check, not the last. Spec 023's task T001 institutionalised it.

```bash
grep -n "master_social_media\|social platform" .specify/memory/constitution.md
grep -n "Version.*6\.2\.0" .specify/memory/constitution.md
```

Principle VII's surface list is closed. If the amendment naming this surface is absent, **stop** —
the `Family` constant must not be written before the gate is open, and `/speckit-constitution` is
the way to open it. Confirm ARCHITECTURE.md, PRD.md and SCHEMA.md moved in the same change.

## Gate 1 — schema and seed

```bash
docker compose exec postgres psql -U postgres -d ticketing -c \
  "SELECT id, name, icon, created_by FROM master_social_media ORDER BY id;"
```

Expect **exactly 9 rows**, ids 1–9, WhatsApp at **id 1**, "Other" at id 9 with `lucide:link-2`, and
`created_by = 'SYSTEM'` throughout.

Then prove the identity sequence was reset — this is the trap `OVERRIDING SYSTEM VALUE` leaves
behind:

```bash
docker compose exec postgres psql -U postgres -d ticketing -c \
  "INSERT INTO master_social_media (name, icon, created_by) VALUES ('__probe', 'lucide:link-2', 'SYSTEM') RETURNING id;"
# MUST return 10. If it errors on a duplicate key, the setval was forgotten.
docker compose exec postgres psql -U postgres -d ticketing -c \
  "DELETE FROM master_social_media WHERE name = '__probe';"
```

## Gate 2 — the icon catalogs have not drifted

```bash
cd frontend && npx vitest run scripts/generate-icon-keys.test.ts
```

Both assertions must pass. If either fails, regenerate and commit the result with the package bump:

```bash
cd frontend && bun scripts/generate-icon-keys.mjs
```

Verify the lucide file did **not** change — that is the contract:

```bash
git diff --exit-code backend/internal/event/iconkeys/icon_keys.txt && echo "lucide catalog unchanged — correct"
```

## Gate 3 — backend tiers

```bash
cd backend && ./scripts/test.sh ./...
```

Four things must be covered, and three of them fail silently if written naively:

1. **Population, not just correctness.** A cache that never populates and one that works perfectly
   return the *same* platform list. Seed the fake store with a sentinel the database could never
   produce and assert the second read returns it (`internal/order/gender_cache_test.go`).
2. **Reads never invalidate.** Assert `gen:master` is literally absent before, **unchanged after
   reads**, and moved only by a real `Invalidate` (`pkg/cache/master_test.go:101-131`). Getting this
   wrong makes the two master surfaces evict each other forever while every functional test passes.
3. **Key distinctness and scope isolation** (`pkg/cache/master_test.go`).
4. **CRUD**: round-trip in stable order, duplicate-platform conflict, malformed-URL refusal, and a
   link id from another event returning **404, not an edit** (the IDOR guard).

Also confirm the generated code is in sync:

```bash
cd backend && sqlc generate && git diff --exit-code internal/
```

## Gate 4 — frontend tiers

```bash
cd frontend && npx vitest run
```

The `next/navigation` mock must grow a `useParams` entry — copy the mutable module-scope pattern at
`components/event/event-frame.test.tsx:13-16`.

**The assertion that matters most**: on a non-event page the Help link must render the operator
fallback **immediately**. `useEventBySlug("")` is `enabled:false`, and in TanStack Query v5 that
means `status:'pending'` forever — a component branching on `isPending` leaves the Help link in a
permanent loading state on every non-event page, violating FR-020. Assert the `href`, not a spinner.

## Gate 5 — acceptance suite (Principle VIII)

```bash
cd e2e && npm test          # headless
cd e2e && npm run test:slow # headed, slowed for a human
```

New coverage in `e2e/specs/event-social.spec.ts`:

1. An event with links renders each mark in the footer, with the **exact** accessible name and the
   **exact** href. (Marks are icon-only with `aria-label`, so a regex over footer text would pass
   against a footer rendering nothing — the README's "assert exact labels" rule exists because a
   real false green happened.)
2. A non-event page renders **no** social row.
3. The Help link resolves to all three destinations — the event's WhatsApp, the operator's number on
   an event without WhatsApp, the operator's number on a non-event page — asserted via
   `toHaveAttribute('href', …)` on `getByRole('link', {name: /help/i})`.
4. The admin authoring round-trip, arranged **through the real API**, never by writing rows directly.

Then the mode that actually proves Principle VII's kill switch:

```bash
cd e2e && E2E_CACHE_ENABLED=false npm test
```

**This spec must not skip in that run.** Only scenarios whose entire subject is the accelerator may
skip; FR-020–FR-023 are user-visible behaviour and must pass in both modes.

## Gate 6 — fixture damage check

The single most likely way to break every event page in the test suite:

```bash
grep -n "master_social_media" e2e/support/db.ts backend/internal/testsupport/testsupport.go
```

Expect it to appear **only** in a comment or an exclusion — never in a TRUNCATE list. Both lists are
hand-maintained and deliberately omit migration-seeded master data. If it is truncated, the nine
platforms vanish, every event page loses its marks, and the failures look like feature bugs rather
than fixture damage.

`event_social_media` **should** be listed (it is cascaded via `events` anyway, but explicitly is
better than by accident).

## Gate 7 — manual walkthrough

1. Admin → an event → social media section. Add Instagram with a valid URL. Save.
2. Add Instagram **again** → refused, naming the conflict (FR-014).
3. Add a malformed URL → refused, naming the problem (FR-015).
4. Guest → that event's page. The mark is in the footer, opens in a new tab, and reaches the URL.
5. Tab to the mark. It is reachable by keyboard and announces its platform.
6. Add WhatsApp to the event. The header Help link now reaches the event's WhatsApp.
7. Delete the WhatsApp link. Help falls back to the operator's number.
8. Go to `/` and `/events`. **No** social row. Help reaches the operator's number.
9. Delete an event that has links → succeeds; no orphan rows remain.
10. `docker compose exec redis redis-cli FLUSHALL` → every page still renders correctly, just
    slower. Nothing errors.
11. Stop Redis entirely and restart the API → **it must still start and serve** (Principle VII).
