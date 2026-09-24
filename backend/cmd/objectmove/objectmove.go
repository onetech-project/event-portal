package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"time"

	"github.com/google/uuid"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/cache"
)

// The decisions of the command, apart from its wiring in main.go, so a test can
// hold them without a database, a store or a cache. The contract is
// specs/032-private-object-store/contracts/objectmove-cli.md.

// Exit codes. The operator re-runs while the code is exitRerun; exitNeedsPerson
// lists the rows that need a person.
const (
	exitDone        = 0
	exitFatal       = 1
	exitRerun       = 2
	exitNeedsPerson = 3
)

// orphanAge is fixed, not a flag: a file younger than an hour may be one whose
// row is still being written.
const orphanAge = time.Hour

const maxBatch = 10_000

// options is what the operator asked for.
type options struct {
	apply      bool
	batch      int
	orphans    bool
	cacheOffOK bool
}

// parseFlags reads the command line. Every default is the safe one: a dry run,
// with phase B off — a file this database does not reference may be one that
// another database, sharing the bucket, still needs.
func parseFlags(args []string, output io.Writer) (options, error) {
	var o options
	fs := flag.NewFlagSet("objectmove", flag.ContinueOnError)
	fs.SetOutput(output)
	fs.BoolVar(&o.apply, "apply", false,
		"move for real; without it nothing is copied, updated or deleted")
	fs.IntVar(&o.batch, "batch", 100, "rows fetched per page")
	fs.BoolVar(&o.orphans, "orphans", false,
		"also remove legacy files over an hour old that no row in THIS database references; "+
			"only on a bucket this environment owns alone")
	fs.BoolVar(&o.cacheOffOK, "cache-off-ok", false,
		"allow -apply with no read cache configured; only when the API itself runs with the cache off")
	if err := fs.Parse(args); err != nil {
		return o, err
	}
	if fs.NArg() > 0 {
		return o, fmt.Errorf("unexpected argument %q", fs.Arg(0))
	}
	if o.batch < 1 || o.batch > maxBatch {
		return o, fmt.Errorf("-batch must be between 1 and %d", maxBatch)
	}
	return o, nil
}

// cacheOffWarning is printed whenever no read cache is configured, dry run or
// not: the command cannot then clear the cached event lists after a banner
// moves, and an API that DOES cache keeps naming the deleted original.
const cacheOffWarning = "objectmove: no read cache is configured (CACHE_ENABLED=false or REDIS_URL empty), " +
	"so the cached event lists cannot be cleared after a banner moves; " +
	"if the API caches, its listing may name a deleted banner for up to CACHE_TTL"

// errCacheOff refuses a cache-off -apply the operator has not vouched for.
var errCacheOff = errors.New("-apply with no read cache configured is refused: " +
	"add -cache-off-ok only if the API itself runs with the cache off")

// cacheRefusal decides whether a run with no read cache may proceed. A dry run
// always may; it deletes nothing.
func cacheRefusal(o options) error {
	if o.apply && !o.cacheOffOK {
		return errCacheOff
	}
	return nil
}

// invalidator is the subset of the read cache the command uses.
type invalidator interface {
	Invalidate(ctx context.Context, scopes ...cache.Scope) error
}

// clearEventLists clears the catalogue and each named event's scope, and
// RETURNS the error so the mover keeps the original rather than deleting a file
// a cached listing may still name.
func clearEventLists(c invalidator) func(context.Context, ...uuid.UUID) error {
	return func(ctx context.Context, eventIDs ...uuid.UUID) error {
		scopes := make([]cache.Scope, 0, len(eventIDs)+1)
		scopes = append(scopes, cache.Events())
		for _, id := range eventIDs {
			scopes = append(scopes, cache.Event(id))
		}
		return c.Invalidate(ctx, scopes...)
	}
}

// moveOptions builds the mover's options from the flags. onBrandMoved is nil
// with the cache off.
func moveOptions(o options, onBrandMoved func(context.Context, ...uuid.UUID) error) points.MoveOptions {
	return points.MoveOptions{
		Apply:        o.apply,
		Batch:        int32(o.batch), //nolint:gosec // bounded by parseFlags
		Orphans:      o.orphans,
		OrphanAge:    orphanAge,
		Now:          time.Now,
		OnBrandMoved: onBrandMoved,
	}
}

// exitCode maps a finished run to what the operator does next. A re-runnable
// row outranks one that needs a person: re-running is cheap and loses nothing,
// and the rows needing a person are still listed when it ends. An interrupted
// run is re-runnable by definition.
func exitCode(r points.MoveReport) int {
	if r.Interrupted || r.Failed > 0 || r.SkippedChanged > 0 || r.SkippedPending > 0 {
		return exitRerun
	}
	if r.SkippedMissing > 0 || r.SkippedUnresolved > 0 {
		return exitNeedsPerson
	}
	return exitDone
}

// printReport writes one line per row needing attention, one per orphan, then
// the summary, in the contract's field order.
func printReport(w io.Writer, r points.MoveReport, apply bool) {
	for _, p := range r.Problems {
		fmt.Fprintf(w, "objectmove: %s %s: %s\n", p.Kind, p.Key, p.Reason)
	}
	for _, key := range r.OrphanCandidates {
		fmt.Fprintf(w, "objectmove: ORPHAN %s\n", key)
	}
	if r.Interrupted {
		fmt.Fprintln(w, "objectmove: INTERRUPTED after the row in flight; run it again to finish")
	}
	mode := "dry run"
	if apply {
		mode = "apply"
	}
	fmt.Fprintf(w, "objectmove: done (%s) moved=%d relinked=%d skipped_unclaimed=%d skipped_rejected=%d "+
		"skipped_pending=%d skipped_missing=%d skipped_changed=%d skipped_unresolved=%d failed=%d kept=%d "+
		"orphans=%d remaining=%d\n",
		mode, r.Moved, r.Relinked, r.SkippedUnclaimed, r.SkippedRejected,
		r.SkippedPending, r.SkippedMissing, r.SkippedChanged, r.SkippedUnresolved, r.Failed, r.Kept,
		r.Orphans, r.Remaining)
}
