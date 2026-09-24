package points

import (
	"context"
	"errors"
	"fmt"
	"path"
	"time"

	"github.com/google/uuid"

	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// ═════════════════════════════════════════════════════════════════════════════
// THE ONE-TIME MOVE (spec 032 FR-026; research R15; contracts/objectmove-cli.md).
//
// Every file uploaded before spec 032 sits under proofs/, stories/ or brand/,
// three dated folders deep. This carries each one to its flat FR-025 path —
// tenant/, visitor/, event/ with one date folder — and points its row there.
//
// IT HANDLES PAYMENT EVIDENCE, so every rule below is about never losing a file:
//
//   - per file, in this order: copy → rekey the row → (brand) clear the cached
//     event lists → delete the original. The original is NEVER deleted before
//     its row points at the copy. A failure at any step leaves the original in
//     place and the row pointing at a file that exists;
//   - the new path is built from the DATABASE (LegacyUpload.Owner), never parsed
//     out of the old key (spec 028 FR-094). Only the file name is read from it;
//   - a dry run is the default (Apply false) and touches nothing;
//   - removing a file NO row references (phase B) is opt-in, because in a shared
//     bucket "no row here" does not mean "garbage";
//   - an interrupt stops the run BETWEEN rows. The row in flight finishes, so a
//     Ctrl-C never leaves an original behind a rekeyed row.
//
// Why a Mover and not a Service method: NewService wants a tickets dependency
// and a ranking cache this never uses, and the command would have to build both.
// ═════════════════════════════════════════════════════════════════════════════

// ObjectMover is the object store as the move needs it: server-side operations
// on the dial client, never links. *objectstore.MinIO satisfies it.
type ObjectMover interface {
	Exists(ctx context.Context, key string) (bool, error)
	Copy(ctx context.Context, src, dst, cacheControl string) error
	Remove(ctx context.Context, keys ...string) error
	ListOlderThan(ctx context.Context, prefix string, cutoff time.Time) ([]string, error)
}

// MoveOptions configures one run.
type MoveOptions struct {
	// Apply writes. Without it the run only reports what it would do.
	Apply bool
	// Batch is the page size, keyset by uploads.id. Zero means 100.
	Batch int32
	// Orphans runs phase B: legacy files older than OrphanAge that no row in
	// THIS database references. Opt-in — see the package note.
	Orphans   bool
	OrphanAge time.Duration
	// Now is the clock phase B's cutoff is taken from. Nil means time.Now.
	Now func() time.Time
	// OnBrandMoved clears the cached event lists: Events() plus Event(id) for
	// each id, or Events() alone with none. The listing caches each event's
	// banner KEY, so it must forget a moved banner before the original goes. An
	// error keeps the original. Nil does nothing.
	OnBrandMoved func(ctx context.Context, eventIDs ...uuid.UUID) error
}

// Problem kinds, as the command prints them.
const (
	ProblemFailed     = "FAILED"
	ProblemKept       = "KEPT"
	ProblemMissing    = "MISSING"
	ProblemUnresolved = "UNRESOLVED"
	ProblemChanged    = "CHANGED"
)

// RowProblem is one row that needs attention.
type RowProblem struct {
	ID     uuid.UUID
	Key    string
	Kind   string
	Reason string
}

// MoveReport is what a run did, or on a dry run would do.
type MoveReport struct {
	Moved             int
	Relinked          int
	SkippedUnclaimed  int
	SkippedRejected   int
	SkippedPending    int
	SkippedMissing    int
	SkippedChanged    int
	SkippedUnresolved int
	Failed            int
	Kept              int
	Orphans           int
	// Interrupted is set when the run's context was cancelled before every row
	// was read. A re-run finishes it.
	Interrupted bool
	// Remaining is how many rows are still under a replaced folder after the
	// run. Informational: unclaimed and rejected rows stay there by design.
	Remaining int64

	Problems         []RowProblem
	OrphanCandidates []string
}

func (r *MoveReport) problem(id uuid.UUID, key, kind, reason string) {
	r.Problems = append(r.Problems, RowProblem{ID: id, Key: key, Kind: kind, Reason: reason})
}

// ErrOrphanAgeRequired refuses phase B with no age: a cutoff of "now" would take
// a file that landed a moment ago, before its row was written.
var ErrOrphanAgeRequired = errors.New("points: removing orphans needs a positive orphan age")

// notificationGrace is how long after its upload a claimed, unverified proof is
// left where it is, in case its store notification is still on its way. The
// store retries a webhook it could not deliver, so this is generous: a day costs
// the operator one re-run, and moving too early costs the proof its
// verification for good (see moveOne).
const notificationGrace = 24 * time.Hour

// Mover runs the one-time move over the uploads table.
type Mover struct {
	repo *Repository
	log  *logger.Logger
}

// NewMover builds a Mover.
func NewMover(repo *Repository, log *logger.Logger) *Mover {
	return &Mover{repo: repo, log: log}
}

// pendingDelete is a brand original waiting for the end of phase A.
type pendingDelete struct {
	id  uuid.UUID
	key string
}

// MoveLegacyUploads runs phase A over every legacy row, then phase B if asked.
//
// A returned error is fatal (the database could not be read); the report holds
// what was done before it. Everything row-level is counted, not returned.
//
// Cancelling ctx is an INTERRUPT, not an abort: no new row is started, the row
// in flight finishes, the brand originals already moved are still removed, and
// the report comes back with Interrupted set and phase B skipped. Every store
// and database call therefore runs on a context the interrupt does not cancel —
// cancelling a row half-way (copied and rekeyed, say, but its original never
// deleted) is exactly the state an interrupt must not leave behind.
func (m *Mover) MoveLegacyUploads(ctx context.Context, store ObjectMover, opts MoveOptions) (MoveReport, error) {
	var r MoveReport
	if opts.Orphans && opts.OrphanAge <= 0 {
		return r, ErrOrphanAgeRequired
	}
	interrupt := ctx
	ctx = context.WithoutCancel(ctx)
	if opts.Now == nil {
		opts.Now = time.Now
	}
	if opts.Batch <= 0 {
		opts.Batch = 100
	}
	notify := opts.OnBrandMoved
	if notify == nil {
		notify = func(context.Context, ...uuid.UUID) error { return nil }
	}

	// Originals left in place this run. Phase B must never take one: a brand
	// original is kept because clearing the cache failed, so an API instance's
	// cached listing may still name it.
	kept := map[string]bool{}
	var brandOriginals []pendingDelete

	after := uuid.Nil
	for !r.Interrupted {
		page, err := m.repo.LegacyUploads(ctx, after, opts.Batch)
		if err != nil {
			return r, err
		}
		for _, u := range page {
			if interrupt.Err() != nil {
				r.Interrupted = true
				break
			}
			after = u.ID
			m.moveOne(ctx, store, opts, notify, u, &r, kept, &brandOriginals)
		}
		if int32(len(page)) < opts.Batch {
			break
		}
	}

	// Brand originals go LAST, after one final clear of the event lists. A
	// listing load that read an old key before its row moved could have cached
	// it again during the run; this orphans that entry before the file it names
	// disappears. (A load in flight across this very call can still cache an old
	// key — accepted, bounded by CACHE_TTL: research R15.)
	if len(brandOriginals) > 0 {
		if err := notify(ctx); err != nil {
			for _, b := range brandOriginals {
				r.Kept++
				kept[b.key] = true
				r.problem(b.id, b.key, ProblemKept, "final cache invalidation failed: "+err.Error())
			}
		} else {
			for _, b := range brandOriginals {
				if err := store.Remove(ctx, b.key); err != nil {
					r.Kept++
					kept[b.key] = true
					r.problem(b.id, b.key, ProblemKept, "delete: "+err.Error())
				}
			}
		}
	}

	// An interrupted run does not start phase B: the operator asked it to stop.
	if opts.Orphans && !r.Interrupted {
		m.sweepOrphans(ctx, store, opts, notify, &r, kept)
	}

	remaining, err := m.repo.CountLegacyUploads(ctx)
	if err != nil {
		return r, err
	}
	r.Remaining = remaining
	return r, nil
}

// moveOne classifies one legacy row and, with Apply, moves it.
func (m *Mover) moveOne(ctx context.Context, store ObjectMover, opts MoveOptions,
	notify func(context.Context, ...uuid.UUID) error, u LegacyUpload,
	r *MoveReport, kept map[string]bool, brandOriginals *[]pendingDelete,
) {
	brand := u.Type == objectstore.TypeEventBanner || u.Type == objectstore.TypeEventLogo
	switch {
	case !u.RefID.Valid:
		r.SkippedUnclaimed++ // a later run moves it once claimed; else the sweeper takes it
		return
	case u.ScanState == scanRejected:
		r.SkippedRejected++ // verification already removed its file
		return
	case u.ScanState == scanPending:
		r.SkippedPending++ // a later run moves it once its verdict is in
		return
	case u.ScanState == scanAwaiting && !brand && opts.Now().Sub(u.CreatedAt) < notificationGrace:
		// Its store notification may not have arrived yet. The rekey marks a
		// moved row landed, so the copy's notification cannot enqueue it (the
		// guard on MarkUploadLanded) — and the original's, arriving late, names
		// a key no row holds any more. Moved now, it would never be verified.
		// Brand files are exempt: they never get a notification.
		r.SkippedPending++
		return
	}

	eventID, tenantID, ok := u.Owner()
	if !ok {
		r.SkippedUnresolved++
		r.problem(u.ID, u.ObjectKey, ProblemUnresolved, "the transaction or submission it belongs to was not found")
		return
	}
	newKey, err := objectstore.KeyFor(u.Type, eventID, tenantID, u.CreatedAt, path.Base(u.ObjectKey))
	if err != nil {
		r.SkippedUnresolved++
		r.problem(u.ID, u.ObjectKey, ProblemUnresolved, err.Error())
		return
	}

	exists, err := store.Exists(ctx, u.ObjectKey)
	if err != nil {
		r.Failed++
		r.problem(u.ID, u.ObjectKey, ProblemFailed, err.Error())
		return
	}
	if !exists {
		m.relink(ctx, store, opts, notify, u, newKey, eventID, brand, r)
		return
	}
	if !opts.Apply {
		r.Moved++
		return
	}

	cacheControl := ""
	if brand {
		cacheControl = objectstore.BrandCacheControl // spec 031 FR-008b, never set before (R21)
	}
	if err := store.Copy(ctx, u.ObjectKey, newKey, cacheControl); err != nil {
		r.Failed++
		r.problem(u.ID, u.ObjectKey, ProblemFailed, "copy: "+err.Error())
		return
	}
	moved, err := m.repo.RekeyUpload(ctx, u.ID, u.ObjectKey, newKey)
	if err != nil {
		r.Failed++
		r.problem(u.ID, u.ObjectKey, ProblemFailed, err.Error())
		m.dropUnreferencedCopy(ctx, store, newKey)
		return
	}
	if !moved {
		r.SkippedChanged++
		r.problem(u.ID, u.ObjectKey, ProblemChanged, "the row changed during the run; nothing was deleted")
		m.dropUnreferencedCopy(ctx, store, newKey)
		return
	}
	r.Moved++

	if brand {
		if err := notify(ctx, eventID); err != nil {
			r.Kept++
			kept[u.ObjectKey] = true
			r.problem(u.ID, u.ObjectKey, ProblemKept, "cache invalidation failed: "+err.Error())
			return
		}
		*brandOriginals = append(*brandOriginals, pendingDelete{id: u.ID, key: u.ObjectKey})
		return
	}
	if err := store.Remove(ctx, u.ObjectKey); err != nil {
		r.Kept++
		kept[u.ObjectKey] = true
		r.problem(u.ID, u.ObjectKey, ProblemKept, "delete: "+err.Error())
	}
}

// relink handles a row whose original is missing. If a copy already sits at the
// new key — a database restored from a backup taken before the move — the row
// is pointed at it and nothing is copied. Otherwise the file is gone and a
// person has to look.
func (m *Mover) relink(ctx context.Context, store ObjectMover, opts MoveOptions,
	notify func(context.Context, ...uuid.UUID) error, u LegacyUpload,
	newKey string, eventID uuid.UUID, brand bool, r *MoveReport,
) {
	there, err := store.Exists(ctx, newKey)
	if err != nil {
		r.Failed++
		r.problem(u.ID, u.ObjectKey, ProblemFailed, err.Error())
		return
	}
	if !there {
		r.SkippedMissing++
		r.problem(u.ID, u.ObjectKey, ProblemMissing, "original not found")
		return
	}
	if !opts.Apply {
		r.Relinked++
		return
	}
	moved, err := m.repo.RekeyUpload(ctx, u.ID, u.ObjectKey, newKey)
	if err != nil {
		r.Failed++
		r.problem(u.ID, u.ObjectKey, ProblemFailed, err.Error())
		return
	}
	if !moved {
		// The copy at newKey was already there before this run, so it is not
		// ours to remove.
		r.SkippedChanged++
		r.problem(u.ID, u.ObjectKey, ProblemChanged, "the row changed during the run; nothing was deleted")
		return
	}
	r.Relinked++
	if brand {
		if err := notify(ctx, eventID); err != nil {
			// No original to keep — it was already gone. The listing forgets the
			// old key within CACHE_TTL.
			m.log.WarnContext(ctx, "relinked brand asset; the cached event lists were not cleared",
				"upload_id", u.ID.String(), "error", err.Error())
		}
	}
}

// dropUnreferencedCopy removes a copy this run just made, but only if no row
// references it: after a rekey that errored, the UPDATE may have committed.
func (m *Mover) dropUnreferencedCopy(ctx context.Context, store ObjectMover, key string) {
	referenced, err := m.repo.UploadKeyExists(ctx, key)
	if err != nil || referenced {
		return
	}
	if err := store.Remove(ctx, key); err != nil {
		m.log.WarnContext(ctx, "an unreferenced copy could not be removed", "key", key, "error", err.Error())
	}
}

// sweepOrphans is phase B: legacy files older than OrphanAge that no row in THIS
// database references. With Apply they are removed; without, only listed.
func (m *Mover) sweepOrphans(ctx context.Context, store ObjectMover, opts MoveOptions,
	notify func(context.Context, ...uuid.UUID) error, r *MoveReport, kept map[string]bool,
) {
	cutoff := opts.Now().Add(-opts.OrphanAge)
	removedBrand := false
	for _, folder := range objectstore.LegacyFolders() {
		folder += "/"
		keys, err := store.ListOlderThan(ctx, folder, cutoff)
		if err != nil {
			r.Failed++
			r.problem(uuid.Nil, folder, ProblemFailed, "list: "+err.Error())
			continue
		}
		for _, key := range keys {
			if kept[key] {
				continue // never an original kept earlier in this same run
			}
			referenced, err := m.repo.UploadKeyExists(ctx, key)
			if err != nil {
				r.Failed++
				r.problem(uuid.Nil, key, ProblemFailed, err.Error())
				continue
			}
			if referenced {
				continue
			}
			if opts.Apply {
				if err := store.Remove(ctx, key); err != nil {
					r.Failed++
					r.problem(uuid.Nil, key, ProblemFailed, fmt.Sprintf("remove orphan: %v", err))
					continue
				}
				if objectstore.IsBrandKey(key) {
					removedBrand = true
				}
			}
			r.Orphans++
			r.OrphanCandidates = append(r.OrphanCandidates, key)
		}
	}
	if removedBrand {
		if err := notify(ctx); err != nil {
			m.log.WarnContext(ctx, "orphaned brand files removed; the cached event lists were not cleared",
				"error", err.Error())
		}
	}
}
