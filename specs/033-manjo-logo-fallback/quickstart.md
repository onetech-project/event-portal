# Quickstart: validating the Manjo fallback

**Feature**: [spec.md](./spec.md) · **Contracts**: [brand-mark-ui.md](./contracts/brand-mark-ui.md), [document-mark.md](./contracts/document-mark.md)

This guide is for checking the feature, not for building it. Every command runs
from the repository root unless a step says otherwise.

## Prerequisites

```bash
# Services the runner does not own. Mailpit and the object store are both
# required: the delivery scenarios read the real message, and the fallback
# scenarios need a real logo to fail.
REDIS_PORT=6380 docker compose up -d postgres redis mailpit objectstore objectstore-init
docker compose run --rm migrate up
# The test database is NOT migrated by the line above. Migrate ticketing_test too.
```

Two cautions:

- **Never run the Go suite and the acceptance suite at the same time.** They
  share `ticketing_test`, and the Go suite truncates it.
- **Free the four e2e ports first:** 3100, 8100, 8101 and 8102.

## 1. Seen red first

Do this before any fix lands. Principle VIII requires each regression test to have
been seen failing against today's code.

| Requirement | Test | Red today because |
|---|---|---|
| FR-014 | Go: render an e-ticket whose `Branding.Logo` is a 16-bit PNG (R7). Its `/Subtype /Image` count must equal that of a no-logo render. | gofpdf refuses the image and the band falls to text, so it has one image fewer |
| FR-008 | e2e: abort the event logo's request in the browser on the leaderboard board, then assert the Manjo mark is visible | the browser shows a broken image |

```bash
cd backend && GOFLAGS=-mod=readonly ./scripts/test.sh ./internal/notification/...
cd frontend && bun run test:e2e -- specs/visitor-leaderboard.spec.ts
```

Record each red result in the change, then apply the fix.

## 2. Unit tiers

```bash
cd backend && GOFLAGS=-mod=readonly ./scripts/test.sh ./internal/notification/... ./cmd/api/...
cd frontend && bun run test:unit:fast components/layout components/visitor/points components/shared/event-detail components/admin components/super-admin
```

Expected:

- The asset hash test passes in **both** tiers against
  `b324df49…e164b4a6`.
- The `EventMark` ladder tests cover null, `""`, a load error, a pre-hydration
  failure, a Manjo failure (text) and a reset on a new URL.
- The guest header produces identical markup with no data and with a null
  `logo_url` (SC-007).
- `cid:manjo.png` and `alt="Manjo"` appear in the email body when there is no
  event logo, and `alt` is the event's name when there is one.

## 3. Repository gates

```bash
cd frontend && bun run lint --max-warnings=0
cd frontend && bun run census          # event-mark.tsx is now a client file
cd frontend && bun run build:check     # route modes MUST be unchanged
rg -n "jive-logo|LOGO JIVE|manjo_white" frontend backend assets   # MUST print nothing
```

The `rg` check excludes `specs/`, where the history stays as written.

## 4. Acceptance, scoped to this feature

```bash
cd frontend && bun run test:e2e -- \
  specs/guest-purchase.spec.ts specs/dead-ends.spec.ts specs/staff-rbac.spec.ts \
  specs/visitor-leaderboard.spec.ts specs/story-mission.spec.ts specs/admin-event.spec.ts
```

Expected:

- **Listing and unknown event:** `img` named "Manjo" visible, `src` ends
  `/brand/manjo.png`.
- **Root not-found and operator 404s:** no `img` named "Manjo".
- **An unbranded event's journey, dead end, leaderboard and mission:** the Manjo
  mark visible, with no ticket glyph and no event name in the header.
- **A branded event:** its own logo, unchanged.
- **A logo whose request is aborted:** the Manjo mark, never a broken image.
- **Admin rail for an unbranded event, and the Super Admin rail:** the Manjo mark.
- **The delivered email for an unbranded event:** an inline part `manjo.png` whose
  bytes equal `frontend/public/brand/manjo.png`.

A scoped pass is evidence about this feature only. The whole-suite runs, in both
cache modes and both throttling modes, belong to the maintainer.

## 5. By eye

Things the suites do not measure.

1. **The 360 px header (SC-004).** Open `/events` at 360 px wide. The Manjo mark,
   the Events tab and Help all sit on one row, with no horizontal scroll, and the
   bar's height matches 1280 px wide.
2. **Both themes (FR-002).** In the staff console, toggle light and dark. The same
   green mark reads on both.
3. **The documents (SC-003, SC-005).** Open the Mailpit message for an unbranded
   order:
   - the green mark sits on the dark band, sharp and undistorted;
   - in `tickets.pdf` at 200% zoom, the mark is crisp, right-aligned in the top
     band, and clear of "Ticket N of M".
