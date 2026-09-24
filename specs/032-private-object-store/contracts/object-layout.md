# Contract: Where Files Live in the Bucket

This contract binds the application, the store's notification configuration, and anyone who
browses the bucket. Spec FR-025 and FR-026; research R13, R14 and R16.

## Grammar

```text
key      = folder "/" owner "/" date "/" file
folder   = "tenant" | "visitor" | "event"
owner    = event-id "/" tenant-id        ; folder = tenant
         | event-id                      ; folder = visitor | event
date     = YYYY "-" MM "-" DD            ; UTC
file     = uuid "." ("jpg" | "png")      ; fresh random UUID per upload; ext from pinned content type
```

| Upload type (`master_upload_type`) | Folder | Treatment |
|---|---|---|
| 1 tenant payment proof | `tenant` | evidence: signed per read, 5 minutes, never reused |
| 2 event banner, 3 event logo | `event` | brand: signed link reused for up to 6 days |
| 4, 5, 6 visitor story proofs | `visitor` | evidence |

## Guarantees

- **Depth.** Every file under `tenant/`, `visitor/` or `event/` sits exactly two folders
  below its top-level folder, or three for `tenant/` (SC-010). The legacy folders below are
  outside this rule.
- **No personal data.** Ids and a date only; never an email, a name or a username.
- **Keys are server-chosen and unique** (`uploads.object_key UNIQUE`). A client never names a
  key.
- **Only the top-level folder is meaningful to the application.** No code derives an owner,
  an event or a permission from the rest of a key (spec 028 FR-094). The move reads the file
  name, and nothing else.
- **One guard compares a key with an owner, and derives nothing from it.**
  `ClaimStoryUpload` (`backend/internal/points/queries/points.sql`) attaches a story proof
  to a submission only if its key starts `visitor/<event>/`, or the legacy
  `stories/<event>/`, where `<event>` is the event the submission names. The event comes
  from the submission, and the key is only checked against it, so a proof minted for one
  event cannot be claimed for another. The guard can refuse a claim but never grant one.
  The legacy clause goes with the rest of the legacy-folder code (research R13).

## Legacy folders (read-only, until the move reports nothing left)

| Folder | Old shape | Treatment |
|---|---|---|
| `proofs/` | `proofs/<event>/<tenant>/YYYY/MM/DD/<uuid>.<ext>` | evidence |
| `stories/` | `stories/<event>/YYYY/MM/DD/<uuid>.<ext>` | evidence |
| `brand/` | `brand/<event>/YYYY/MM/DD/<uuid>.<ext>` | brand |

The application reads and signs files under these. It never writes a new one there.

After the move, these folders can still hold files that no row in this database references:
another database's files in a shared bucket, and originals the move reported as `KEPT`.
Each one appears in a `-orphans` dry run's list. Only `-orphans -apply`, or a person,
removes one, and only in a bucket that belongs to this environment alone
([objectmove](objectmove-cli.md)).

## Store notifications

| Folder | Registered for `put` notifications | Why |
|---|---|---|
| `tenant/`, `visitor/` | **yes** (new) | Uploads are verified against their declared type (spec 027 FR-156/FR-157). |
| `proofs/`, `stories/` | yes, **kept** | A credential minted by old code during a deploy still lands here. |
| `event/`, `brand/` | no | Brand files come through an admin path that already knows what it sent. |

A server-side copy also triggers a `put` notification, and the move's copies of evidence
land under `tenant/` and `visitor/`, which are registered. That notification never enqueues
the moved row:
- `MarkUploadLanded` enqueues only a row that has never landed: `WHERE object_key = $1 AND
  scan_state = 0 AND landed_at IS NULL`.
- `RekeyUpload` sets `landed_at = COALESCE(landed_at, now())` in the same statement that
  points the row at the copy.
- A notification that arrives before the rekey names a key no row holds yet. One that
  arrives after it finds `landed_at` set. Either way it matches nothing.

The guard exists for a claimed proof that was never verified (`scan_state = 0`), for example
one uploaded while notifications were off. Without it, the copy's notification would put
that proof through verification for the first time, after the move had deleted the
original. Verification could reject it, and a rejection removes the object: the only copy
left. The move carries such a row across as it found it, unverified (research R15).

Ordinary uploads are unaffected. Outside the move, only `MarkUploadLanded` sets `landed_at`,
and it sets `scan_state = 1` in the same statement. A row at `scan_state = 0` therefore has
no `landed_at` unless the move rekeyed it, and the extra condition refuses nothing an
ordinary upload's notification would have matched.
