# Contract: `objectmove`, the One-Time Move

An operator command that moves every existing file from the legacy folders into the
[object layout](object-layout.md). Spec FR-026; research R15.

## Invocation

```bash
# local, from backend/
go run ./cmd/objectmove              # dry run: reports what it would do, writes nothing
go run ./cmd/objectmove -apply       # moves

# a deployed image (built beside /app/seedadmin)
docker compose run --rm --entrypoint /app/objectmove api -apply
```

| Flag | Default | Meaning |
|---|---|---|
| `-apply` | `false` | Without it, nothing is copied, updated or deleted. **Payment evidence is never touched by accident.** |
| `-batch` | `100` | rows fetched per page (keyset by `uploads.id`) |
| `-orphans` | **`false`** | Run phase B: remove legacy originals older than 1 hour (the command fixes `OrphanAge` at `time.Hour`) that **this database's** `uploads` rows do not reference. **Opt-in, because a bucket may be shared.** A file this database does not reference may be one that another database still needs, and it may be payment evidence. The local rig already shares one bucket between the dev and the test database. Use `-orphans` only after confirming the bucket belongs to this environment alone (quickstart §8a). Without `-apply`, it only lists what it would delete, one `objectmove: ORPHAN <key>` line each. Not given, phase B neither lists nor deletes. |
| `-cache-off-ok` | `false` | Required to run `-apply` when no read cache is configured (see below) |

Configuration is the API's own: the database URL, `OBJECTSTORE_*`, and `REDIS_URL` for cache
invalidation. **Run it with the API's own environment.** With the store disabled, the
command refuses to start (exit `1`).

**When no read cache is configured** (`CACHE_ENABLED=false` or an empty `REDIS_URL`), the
command cannot clear the cached event lists after moving a banner. If the API *does* cache,
its listing keeps pointing at deleted banner files for up to `CACHE_TTL` (10 minutes by
default).
- `-apply` in that state is therefore **refused** (exit `1`) unless `-cache-off-ok` is also
  given. Give it only when the API itself runs with the cache off.
- A dry run is never refused, and it prints the same warning.

## Behaviour

- **Every legacy row is read**, keyset by `uploads.id`: every row whose key's top-level
  folder is `proofs`, `stories` or `brand`, whatever its claim or verdict. Each row is
  classified in this order before anything is touched:
  1. `ref_id` NULL: `skipped_unclaimed`. A later run moves it once it is claimed, or the
     orphan sweeper removes it.
  2. `scan_state` 3: `skipped_rejected`. Verification rejected it and the file is gone.
  3. `scan_state` 1: `skipped_pending`. Its verdict is not in yet; a later run moves it.
  4. `scan_state` 0, not a brand file, and uploaded less than 24 hours ago:
     `skipped_pending`. Its store notification may still be on its way (a credential the
     previous release minted during the deploy lands under a legacy folder); a later run
     moves it. Brand files are exempt, because they never get a notification.
  5. owner unresolved: `skipped_unresolved` (below).
- **Owners come from the database.** A brand file's owner is its `ref_id`, a tenant proof's
  is its transaction's `event_id` and `tenant_id`, and a story proof's is its submission's
  `event_id`. The date is `created_at` in UTC. The file name is kept.
- **Unresolvable owners are skipped.** A row whose transaction or submission cannot be
  found yields no event id, and a NULL wherever an owner is needed counts the same. It is
  reported as `skipped_unresolved` and left alone. It never produces a key containing a zero
  UUID.
- **A missing original** is `relinked` when a copy already sits at the new key (for example,
  a database restored from a backup taken before the move): the row is rekeyed and nothing
  is copied. Otherwise it is `skipped_missing` and left alone.
- **Order per file**: copy, then rekey the row, then invalidate the event lists for a brand
  row, then delete the original. The original is never deleted before its row points at the
  copy.
  - The rekey is one auto-committed statement, guarded on the old key and on a settled
    verdict (`scan_state NOT IN (1, 3)`). It also sets `landed_at` if it is unset.
  - An **evidence** original is deleted straight after its rekey.
  - A brand row's invalidation clears `cache.Events()` and `cache.Event(<its event id>)`. If
    it fails, that row's original is **kept**, not deleted.
  - **Brand originals are deleted at the end of phase A**, after one final invalidation of
    `cache.Events()`, not row by row. That final call orphans any listing re-cached during
    the run from a load that read an old key. A listing load in flight across the final
    invalidation itself can still cache an old key; that race is accepted, and it is bounded
    by `CACHE_TTL`.
- **A row changed during the run** (its rekey matches 0 rows, because something moved it or
  its verdict changed) is `skipped_changed`. Its original is not deleted, and the copy just
  made is removed unless some row references its key.
- **A copy's store notification never enqueues a moved row.** The landing guard matches only
  `scan_state = 0 AND landed_at IS NULL`, and the rekey sets `landed_at`. A normal upload is
  unaffected, because its `landed_at` and `scan_state` change in one statement. So a claimed
  legacy proof that was never verified (notifications were off when it was uploaded, say) is
  never put through verification for the first time by the move's copy, where a rejection
  could delete the only copy left. That is why step 4 above waits a day before moving a
  recent one: moved while its original's notification is still coming, it would never be
  verified at all.
- **Brand copies gain** `Cache-Control: public, max-age=31536000, immutable`. Evidence
  copies keep their metadata unchanged.
- **Phase B** (`-orphans`) lists the objects under `proofs/`, `stories/` and `brand/`, and
  takes each one older than one hour that no `uploads` row in this database references.
  With `-apply` it removes them, then invalidates `cache.Events()` once if it removed any
  `brand/` key.
  It **never takes an original KEPT earlier in the same run**. A brand original is kept
  when its cache invalidation failed, so an API instance's cached listing may still name
  it; a later run, after that listing has expired, may remove it.
- **Exclusive**: it holds a PostgreSQL advisory lock for the whole run, and a second run
  exits `1` with `another move is running`.
- **An interrupt stops it between rows** (Ctrl-C or `SIGTERM`). The row in flight
  finishes, whether that is copy, rekey and delete, or a skip. No new row is started,
  phase B does not begin, and the brand originals already moved are still invalidated and
  deleted. The command then prints the summary under an `INTERRUPTED` line and exits `2`.
  A second interrupt kills the process at once. Only a kill like that (or a crash) can
  stop a row between its rekey and its delete, and the original it leaves is an orphan
  candidate.
- **Re-runnable**: rows already on the new layout are never selected. A copy left by an
  interrupted run is overwritten with identical bytes.
- **Never at API startup, and never inside a transaction that also calls the store.**

## Output

One line per row that needs attention, then one line per orphan, then (only for an
interrupted run) an `INTERRUPTED` line, then a summary:

```text
objectmove: FAILED proofs/…/a1b2….jpg: copy: <error>
objectmove: KEPT brand/…/c3d4….png: delete: <error>
objectmove: MISSING stories/…/e5f6….jpg: original not found
objectmove: ORPHAN brand/…/0a1b….png
objectmove: INTERRUPTED after the row in flight; run it again to finish
objectmove: done (apply) moved=412 relinked=0 skipped_unclaimed=3 skipped_rejected=1 skipped_pending=0 skipped_missing=1 skipped_changed=0 skipped_unresolved=0 failed=1 kept=1 orphans=1 remaining=6
```

- The row lines are `objectmove: FAILED|KEPT|MISSING|UNRESOLVED|CHANGED <key>: <reason>`,
  one per failed, kept, missing, unresolved or changed row. A `FAILED` row's original is
  untouched.
- `kept` counts originals left in place after a successful rekey, because the delete or the
  cache invalidation failed. Such an original is referenced by no row and harmless. Only
  `-orphans`, or a person, removes it, and it does not block exit `0`.
- `relinked` counts rows rekeyed onto a copy that already existed, with no copy made.
- `remaining` is informational: after the run, `SELECT count(*) FROM uploads WHERE
  split_part(object_key, '/', 1) IN ('proofs', 'stories', 'brand')`. It includes unclaimed
  and rejected rows, which no run moves while they stay that way.

If a fatal error ends the run after it started (the database stops answering, say), the
lines and the summary are still printed, with what was done before it, and the error
follows on standard error with exit `1`.

A dry run prints the same summary, prefixed `done (dry run)`. `moved` and `relinked` count
what **would** happen, and with `-orphans`, each file phase B **would** delete is listed on
its own `ORPHAN` line and counted in `orphans`. `orphans` is `0` whenever `-orphans` is not
given.

## Exit codes

| Code | Meaning | Operator action |
|---|---|---|
| `0` | Nothing a re-run could move, and nothing needing a person: `failed`, `skipped_changed`, `skipped_pending`, `skipped_missing` and `skipped_unresolved` are all `0`. Unclaimed, rejected and kept rows may remain. | done; run again later to pick up late claims |
| `1` | Fatal: configuration, database, store disabled, lock held, or `-apply` with no cache and no `-cache-off-ok` | fix and re-run |
| `2` | A re-run would make progress: the run was interrupted, or `failed`, `skipped_changed` or `skipped_pending` is above `0` | re-run; every run makes progress and loses nothing |
| `3` | Finished, but rows need a person (`skipped_missing` or `skipped_unresolved` above `0`), and nothing is re-runnable | look into each `MISSING` and `UNRESOLVED` line |

When both `2` and `3` apply, the code is `2`. The operator loop is: re-run while the exit
code is `2`; exit `3` lists the rows that need a person.

## Postconditions after an exit `0` with `remaining = 0`

- `mc ls --recursive <bucket>/proofs/`, `…/stories/` and `…/brand/` list nothing (SC-010),
  **provided** the bucket is not shared, no run was interrupted between a rekey and its
  delete, and no original was kept. Otherwise what is left is referenced by no row in this
  database, and it is one of:
  - a file another database references, in a bucket that is or may be shared (on the local
    rig, one left by a test run);
  - an original a run reported `KEPT`;
  - an original left by a run interrupted between a rekey and its delete.

  Each of them MUST appear in a `-orphans` dry-run list. Only `-orphans -apply` removes
  them, and only on a bucket this environment owns alone. Otherwise list those folders and
  confirm what remains before deciding.
- Every `uploads` row that pointed at an existing file points at one on the new layout,
  with identical bytes (SC-011).
- The code that recognises legacy folders may then be removed, in a later change.
