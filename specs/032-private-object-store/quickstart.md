# Quickstart: Validating a Private Object Store

A run guide. It proves the feature end to end, and it is the operator's rollout procedure
(FR-024). What each check asserts is defined in:
- [contracts/signed-links.md](contracts/signed-links.md)
- [contracts/http-payloads.md](contracts/http-payloads.md)
- [contracts/object-layout.md](contracts/object-layout.md)
- [contracts/objectmove-cli.md](contracts/objectmove-cli.md)

There is no schema migration. The one data change is the move (§7, §8c).

---

## 1. Bring the rig up and re-initialise the bucket

```bash
REDIS_PORT=6380 docker compose up -d postgres redis mailpit objectstore objectstore-init
docker compose logs objectstore-init | tail -8
```

`objectstore-init`'s command changed, so `up -d` recreates and re-runs it on an existing
volume. Its log MUST show both of these:
- the bucket has **no** anonymous access;
- if `OBJECTSTORE_EVENT_TOKEN` is set: notifications for `proofs/`, `stories/`, **`tenant/`
  and `visitor/`**.

If an older container is still around, `docker compose up -d --force-recreate
objectstore-init` forces the run.

## 2. Prove the bucket answers no one anonymously (SC-001)

The check uses the **legacy** `brand/` folder, because that is where the grant lived.
`event/` never had one.

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:9100/ticketing/brand/does-not-exist.png
```

| Answer | Meaning |
|---|---|
| `403` | no anonymous grant: **correct** |
| `404` | anonymous `GetObject` is still granted (the key is simply missing). The init did not remove the grant; see research R10's fallback. |

## 3. Go tiers

Never run these while the acceptance suite is running: both use `ticketing_test`, and the Go
tier truncates it (AGENTS.md).

```bash
cd backend && GOFLAGS=-mod=readonly ./scripts/test.sh \
  ./pkg/objectstore/... ./pkg/cache/... ./pkg/config/... \
  ./internal/event/... ./internal/points/... ./cmd/api/... ./cmd/objectmove/...
```

Expect coverage of each of these:
- **the signer**: host = public base, a trailing `/` accepted, path-style, `X-Amz-Expires`;
- **key layout**: new folders, one UTC date folder, the tenant path including the event;
- **legacy recognition**;
- **`BrandLinks`**: reuse, minimum life, a stale entry **overwritten, not served** (H1),
  refusal of non-brand keys, fail-open;
- **the listing**: a single batch lookup, and backward-compatible decoding;
- **`SaveBrandAsset`**: sets `Cache-Control`;
- **the move** (database-backed, in-memory store): order, re-run, an interrupted run,
  every skip reason including *pending*, *unresolved* and *changed* (its copy removed),
  *relinked*, brand invalidation, a failed invalidation keeping the original (*kept*), a
  late copy notification leaving a moved row unqueued, the `Problems` and
  `OrphanCandidates` lists, and phase B only when `-orphans` is given (a dry run only
  lists);
- **the move command**: dry run by default, `-orphans` off by default with a 1-hour orphan
  age, and `-apply` refused without a cache unless `-cache-off-ok` is given;
- **`architecture_test.go`** still passing.

## 4. Frontend unit tier

```bash
cd frontend && bun run test:unit
```

This covers two things:
- the Super Admin banner preview (FR-021b);
- the FR-017 guard (research R18). It walks `frontend/app`, `frontend/lib` and
  `frontend/components`, skipping `*.test.ts` and `*.test.tsx` (itself included), and fails
  if any other file gains a Next.js caching marker: a line that is only a `"use cache"` or
  `'use cache'` directive, `export const revalidate`, `cacheLife(`, `cacheTag(`,
  `unstable_cache(` or `force-cache`. None exists today. It matches directive syntax, not
  substrings, so the site footer's comment that mentions "use cache" does not trip it.

## 5. Acceptance: this feature's specs only

The whole-suite run, and both cache modes, are the maintainer's (Principle VIII, "Who runs
what"). First, kill anything on ports `3100`, `8100`, `8101` and `8102`. Then:

```bash
cd frontend && bun run test:e2e -- \
  specs/object-store-privacy.spec.ts \
  specs/admin-event.spec.ts \
  specs/guest-purchase.spec.ts \
  specs/visitor-leaderboard.spec.ts \
  specs/story-mission.spec.ts
```

**Seen red first**: "an unsigned request is refused", and "the uploaded banner shows on the
listing". Record both failures in the MR description.

In `guest-purchase.spec.ts`, confirm that "a logo that cannot be fetched" really aborts the
image request under `**/ticketing/event/**`. Watch the request fail; the page passing is not
enough (research R17).

## 6. By hand, against the running API

Run this against a dev API started from `backend/.env`, on the dev database. Port `8100` is
the e2e rig's API, on `ticketing_test`.

```bash
# Upload a logo through the console first, then:
URL=$(curl -s localhost:${APP_PORT:-8080}/api/v1/event/<slug> | jq -r .logo_url); echo "$URL"
```

1. The path is `/ticketing/event/<event-id>/<YYYY-MM-DD>/<uuid>.<ext>` (FR-025). The URL
   carries `X-Amz-Signature` and `X-Amz-Expires=604800`, and its host is the one your
   browser uses.
2. `curl -s -D - -o /dev/null "$URL" | grep -i cache-control` MUST print
   `public, max-age=31536000, immutable`. This is SC-003's precondition, set on save
   (research R21). Use a GET: `curl -I` sends a HEAD, which the link was not signed for,
   so it always answers `403` and prints no header.
3. `curl -s -o /dev/null -w '%{http_code}\n' "${URL%%\?*}"` answers `403`.
4. Run the first `curl` again: the URL is **identical** (the cache is on).
5. Restart the API with `CACHE_ENABLED=false`: the logo still renders, and URLs may differ
   between reads.
6. Stop Redis: the pages still render.

## 7. Rehearse the move locally

1. Check out `main` (the pre-change code) and run it against the **dev** database, not
   `ticketing_test`. Through the console, upload:
   - a banner and a logo for one event;
   - a tenant sale with a proof;
   - one visitor story claim.

   These land under `brand/`, `proofs/` and `stories/`. If the dev database already has
   claimed rows under those folders whose files exist, they are the seed; skip this step.
   The rehearsal on 2026-09-24 used 13 such rows (1 logo, 6 tenant proofs, 6 story proofs)
   and 5 unclaimed ones.
2. Switch back to this branch and restart the API. Pages still show every image: legacy
   folders are signed too.
3. `cd backend && go run ./cmd/objectmove` is a dry run. It reports what would move and
   changes nothing.
4. `go run ./cmd/objectmove -apply` should print `moved=<n>` and exit `0`. Run it with the
   dev `.env`, whose Redis is configured, so each moved banner clears the cached listing.
   With the cache off it refuses unless `-cache-off-ok` is given (contracts/objectmove-cli.md).
   - Exit `2` means a re-run would make progress (`failed`, `skipped_changed` or
     `skipped_pending` above zero): run it again. Exit `3` means rows need a person; the
     `MISSING` and `UNRESOLVED` lines name them.
   - A `KEPT <key>` line names an original left in place after its row moved, because its
     delete or the cache invalidation failed. It is unreferenced and harmless, it does not
     prevent exit `0`, and step 5 accounts for it.
   - **Do not add `-orphans` to an `-apply` run here.** The rig's bucket is shared by the dev
     and test databases. A file only the test database references would look like an
     orphan to the dev database. `go run ./cmd/objectmove -orphans` without `-apply` only
     lists candidates, one `objectmove: ORPHAN <key>` line each, which is safe and worth
     reading.
5. Confirm the result. `mc` is not installed on the host, and the `local` alias exists only
   inside `objectstore-init`, so list the bucket from there, as T060 does:

   ```bash
   docker compose run --rm --entrypoint sh objectstore-init -c '
     mc alias set local http://objectstore:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" &&
     mc tree local/ticketing &&
     mc ls --recursive local/ticketing/brand/ local/ticketing/proofs/ local/ticketing/stories/'
   ```

   - `tenant/`, `visitor/` and `event/` hold every moved file the dev database references,
     each 2–3 levels deep (SC-010);
   - anything still under `brand/`, `proofs/` or `stories/` is either the file of a dev row
     the summary counts in `remaining` (one the move skipped, such as an unclaimed one) or
     MUST appear in a `-orphans` dry run's `ORPHAN` list. Two kinds are expected there:
     files left by earlier **test** runs, from code before this change, which belong to no
     dev row (the shared-bucket case the opt-in exists for), and any original a `KEPT` line
     named. A file less than an hour old is not a candidate yet: repeat the dry run once it
     is;
   - every image and proof still opens (SC-011).
6. Run `-apply` again: `moved=0`, and exit `0` (or `3` again, naming the same rows).
7. **Interrupted run.** Repeat step 1 on a fresh event. Run `-apply` and stop it with
   `Ctrl-C` part-way. A local run of a dozen rows takes milliseconds, so deliver the
   interrupt on a timer instead, with one row per page:
   `timeout --preserve-status -s INT 0.03 ./objectmove -apply -batch 1` (a built binary, not
   `go run`, whose compile time would swallow the timer). An interrupt that lands before
   the run starts kills the process (exit `130`) and changes nothing; lengthen the timer. It finishes the row in flight, prints `INTERRUPTED` above the
   summary, and exits `2`. Re-run it: it finishes with nothing lost. Only a hard kill (a
   second `Ctrl-C`, `kill -9`, a crash) can fall between a row's rekey and its original's
   delete. The original then shows up as an `ORPHAN` candidate in a `-orphans` dry run once
   it is over an hour old. For a brand file that window runs to the end of phase A, where
   brand originals are deleted. That is expected: it is exactly what the opt-in clean-up
   exists for.

---

## 8. Rollout to UAT, then production (FR-022, FR-024, FR-026)

Every step below can be undone independently, and the order matters.

### 8a. Before deploying

1. **Read UAT's `OBJECTSTORE_PUBLIC_BASE_URL`.** It must be `https://host[:port]`,
   optionally with a trailing `/`, and no path. Any other shape makes the new API refuse to
   start (research R1).
2. **Check that the host passes signatures through** (research R11). Open any tenant proof
   in the UAT console. It is a signed GET that exists today, so if it loads, signed GETs
   work.
3. **Register upload notifications for `tenant/` and `visitor/`** on the `uat-jive`
   bucket, alongside the existing ones (contracts/object-layout.md). Nothing lands there
   until the new code does, so this is harmless now.
4. **Confirm the bucket belongs to this environment alone.** Ask whoever administers
   `storage-hwc-api.manjo.co.id` whether anything other than this UAT deployment writes to
   `uat-jive`: another environment, another application, or a backup job. Record the answer
   in the MR.
   - If the answer is not a clear **no**, never run `objectmove` with both `-orphans` and
     `-apply` there (§8c). The move itself is safe in a bucket shared with databases that
     reference different files; only the clean-up of unreferenced files is not.
5. **Find banners that point at the store itself.** These stop working once the grant is
   revoked:

   ```sql
   SELECT id, slug, banner_url FROM events
   WHERE banner_url ILIKE 'https://storage-hwc-api.manjo.co.id/%';
   ```

   Re-upload each one through the console, or clear it.

### 8b. Deploy, then verify

1. Deploy the API and the frontend. No new settings are required.
   - **While old and new instances run side by side**, an old instance cannot link a file
     under `event/`: its key policy doesn't know the folder. A logo uploaded during that
     window briefly shows the icon mark on pages the old instance serves. It resolves once
     the deploy completes, and nothing needs doing.
2. **Upload a new logo** for any event. Check that:
   - it lands under `event/…/<today>/`;
   - it **renders**. No grant covers `event/`, so this alone proves signing works on UAT;
   - its GET returns the long `Cache-Control`.
3. Open an event whose banner and logo are still under `brand/`. It renders through a
   signed link.
4. Change one character of a link's `X-Amz-Signature`. The store MUST refuse it.

If step 2 fails, stop. Nothing is broken for visitors yet, because the old files are still
publicly readable. Diagnose the host or proxy (research R11).

### 8c. Move the existing files

1. `docker compose run --rm --entrypoint /app/objectmove api` is a dry run, run with the
   API's own environment, so its Redis settings match the API's. Read the counts, and any
   per-row `objectmove: …` lines printed above them.
2. `… -apply`. Re-run it while the exit code is `2`: a re-run makes progress on `FAILED`,
   `CHANGED` and *pending* rows (a pending proof moves once its verification verdict is
   in). Exit `3` lists the rows that need a person: `MISSING` ones, whose file is gone, and
   `UNRESOLVED` ones, whose transaction or submission is missing. Exit `0` can still leave
   *unclaimed* rows, which a later run moves once claimed or the orphan sweeper removes,
   *rejected* ones, whose file is already gone, and `KEPT` originals: only step 3 removes
   them, so on a shared bucket they stay until a person removes them, after checking each.
3. **Only if §8a step 4 confirmed the bucket is not shared**: `… -orphans`, a dry run that
   prints one `objectmove: ORPHAN <key>` line per candidate: a legacy file over an hour old
   that no row references. Read the list, then `… -orphans -apply`. This removes originals
   left by an interrupted run, and any a `KEPT` line named. If the bucket is or may be
   shared, skip this step and remove any leftovers by hand, after checking each one.
4. In the storage console, `brand/`, `proofs/` and `stories/` are empty, apart from the
   files of rows the summary still counts in `remaining` and any leftovers step 3
   deliberately skipped. Every such leftover that belongs to no row MUST appear in a
   `-orphans` dry-run list; one that does not is unexplained and needs a person. Open an event page, the listing, the leaderboard, and a tenant
   proof: everything renders (SC-010, SC-011).

### 8d. Revoke the grant

Remove the anonymous-read statement for `uat-jive/brand/*` from the bucket policy, and leave
no anonymous statement at all. After 8c it already covers nothing, but FR-001 requires it
gone.

### 8e. Verify after revoking

1. `curl` any address with its query string stripped. It MUST answer `403`.
2. Walk an event page, the listing, the leaderboard and the console. Every image renders.

### Rolling back

- **Re-adding the grant** needs no code change.
- **Rolling the code back after 8c** leaves brand images **not shown**, with the icon mark
  and placeholder shown instead, but it breaks nothing else. The old code does not know the
  `event/` folder and refuses to link it. Tenant sales and story claims keep working: the
  old code signs proof links for any key and writes new files under the old folders again.
  To restore images, redeploy the new code. Moving files back is not supported.
- **After restoring a database backup taken before the move, run the move once.** Every
  restored row points at an original the move has deleted, while its copy already sits at
  the key the move computes. The move rekeys each such row to its copy without copying,
  and reports it as `relinked`.
