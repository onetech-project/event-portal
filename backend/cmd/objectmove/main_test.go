package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/cache"
)

/*
The command's decisions, held apart from its wiring (contracts/objectmove-cli.md).
The move itself is tested in internal/points/move_test.go; what is here is what
an operator reads: which runs are refused, what the defaults do, and which exit
code sends them back to run it again.
*/

// ─── Flags ─────────────────────────────────────────────────────────────────────

func TestEveryDefaultIsTheSafeOne(t *testing.T) {
	o, err := parseFlags(nil, io.Discard)

	require.NoError(t, err)
	assert.False(t, o.apply, "the default must be a dry run: payment evidence is never touched by accident")
	assert.False(t, o.orphans, "phase B must be opt-in: the bucket may be shared")
	assert.False(t, o.cacheOffOK)
	assert.Equal(t, 100, o.batch)
}

func TestTheFlagsAreRead(t *testing.T) {
	o, err := parseFlags([]string{"-apply", "-orphans", "-cache-off-ok", "-batch", "25"}, io.Discard)

	require.NoError(t, err)
	assert.Equal(t, options{apply: true, orphans: true, cacheOffOK: true, batch: 25}, o)
}

func TestANonsenseBatchOrAStrayArgumentIsRefused(t *testing.T) {
	for _, args := range [][]string{
		{"-batch", "0"},
		{"-batch", "-5"},
		{"-batch", "10001"},
		{"apply"}, // a missing dash must not silently become a dry run the operator thinks applied
	} {
		_, err := parseFlags(args, io.Discard)
		assert.Error(t, err, "%v", args)
	}
}

// ─── The cache-off refusal (analysis M1) ───────────────────────────────────────

func TestWithNoCacheOnlyAVouchedApplyProceeds(t *testing.T) {
	cases := []struct {
		apply, cacheOffOK bool
		refused           bool
	}{
		{apply: false, cacheOffOK: false, refused: false}, // a dry run deletes nothing
		{apply: false, cacheOffOK: true, refused: false},
		{apply: true, cacheOffOK: false, refused: true},
		{apply: true, cacheOffOK: true, refused: false},
	}
	for _, c := range cases {
		err := cacheRefusal(options{apply: c.apply, cacheOffOK: c.cacheOffOK, batch: 100})
		if c.refused {
			assert.ErrorIs(t, err, errCacheOff, "apply=%v cache-off-ok=%v", c.apply, c.cacheOffOK)
		} else {
			assert.NoError(t, err, "apply=%v cache-off-ok=%v", c.apply, c.cacheOffOK)
		}
	}
}

// ─── Options ───────────────────────────────────────────────────────────────────

func TestTheOptionsCarryAnHourOfOrphanAgeAndAClock(t *testing.T) {
	o := moveOptions(options{apply: true, orphans: true, batch: 25}, nil)

	assert.True(t, o.Apply)
	assert.True(t, o.Orphans)
	assert.EqualValues(t, 25, o.Batch)
	assert.Equal(t, time.Hour, o.OrphanAge)
	require.NotNil(t, o.Now)
	assert.WithinDuration(t, time.Now(), o.Now(), time.Minute)
	assert.Nil(t, o.OnBrandMoved, "with the cache off there is nothing to clear")
}

type recordingInvalidator struct {
	scopes []cache.Scope
	err    error
}

func (r *recordingInvalidator) Invalidate(_ context.Context, scopes ...cache.Scope) error {
	r.scopes = append(r.scopes, scopes...)
	return r.err
}

func TestAMovedBannerClearsTheCatalogueAndItsEvent(t *testing.T) {
	rec := &recordingInvalidator{}
	a, b := uuid.New(), uuid.New()

	require.NoError(t, clearEventLists(rec)(context.Background(), a, b))

	assert.Equal(t, []cache.Scope{cache.Events(), cache.Event(a), cache.Event(b)}, rec.scopes)
}

func TestTheFinalClearNamesTheCatalogueAlone(t *testing.T) {
	rec := &recordingInvalidator{}

	require.NoError(t, clearEventLists(rec)(context.Background()))

	assert.Equal(t, []cache.Scope{cache.Events()}, rec.scopes)
}

// The mover keeps the original when clearing fails, so the error must reach it.
func TestAFailedClearIsReturnedNotSwallowed(t *testing.T) {
	boom := errors.New("redis down")

	err := clearEventLists(&recordingInvalidator{err: boom})(context.Background(), uuid.New())

	assert.ErrorIs(t, err, boom)
}

// ─── Exit codes ────────────────────────────────────────────────────────────────

func TestTheExitCodeSaysWhatToDoNext(t *testing.T) {
	cases := []struct {
		name   string
		report points.MoveReport
		want   int
	}{
		{"a clean run", points.MoveReport{Moved: 5, Relinked: 1}, exitDone},
		{"only unclaimed", points.MoveReport{SkippedUnclaimed: 2}, exitDone},
		{"only rejected", points.MoveReport{SkippedRejected: 2}, exitDone},
		{"only kept", points.MoveReport{Kept: 2}, exitDone},
		{"remaining alone", points.MoveReport{Remaining: 9}, exitDone},
		{"failed", points.MoveReport{Failed: 1}, exitRerun},
		{"changed", points.MoveReport{SkippedChanged: 1}, exitRerun},
		{"pending", points.MoveReport{SkippedPending: 1}, exitRerun},
		{"missing", points.MoveReport{SkippedMissing: 1}, exitNeedsPerson},
		{"unresolved", points.MoveReport{SkippedUnresolved: 1}, exitNeedsPerson},
		{"both kinds", points.MoveReport{Failed: 1, SkippedMissing: 1}, exitRerun},
		{"interrupted", points.MoveReport{Interrupted: true, Moved: 3}, exitRerun},
		{"interrupted with a missing row", points.MoveReport{Interrupted: true, SkippedMissing: 1}, exitRerun},
	}
	for _, c := range cases {
		assert.Equal(t, c.want, exitCode(c.report), c.name)
	}
}

// ─── Output ────────────────────────────────────────────────────────────────────

func TestTheReportIsRowsThenOrphansThenTheSummaryInContractOrder(t *testing.T) {
	var out bytes.Buffer
	printReport(&out, points.MoveReport{
		Moved: 412, SkippedUnclaimed: 3, SkippedRejected: 1, SkippedMissing: 1, Failed: 1, Kept: 1,
		Orphans: 1, Remaining: 6,
		Problems: []points.RowProblem{
			{Key: "proofs/a.jpg", Kind: points.ProblemFailed, Reason: "copy: refused"},
			{Key: "brand/c.png", Kind: points.ProblemKept, Reason: "delete: refused"},
			{Key: "stories/e.jpg", Kind: points.ProblemMissing, Reason: "original not found"},
		},
		OrphanCandidates: []string{"brand/o.png"},
	}, true)

	assert.Equal(t, strings.Join([]string{
		"objectmove: FAILED proofs/a.jpg: copy: refused",
		"objectmove: KEPT brand/c.png: delete: refused",
		"objectmove: MISSING stories/e.jpg: original not found",
		"objectmove: ORPHAN brand/o.png",
		"objectmove: done (apply) moved=412 relinked=0 skipped_unclaimed=3 skipped_rejected=1 " +
			"skipped_pending=0 skipped_missing=1 skipped_changed=0 skipped_unresolved=0 failed=1 kept=1 " +
			"orphans=1 remaining=6",
	}, "\n")+"\n", out.String())
}

func TestAnInterruptedRunSaysSoAboveTheSummary(t *testing.T) {
	var out bytes.Buffer
	printReport(&out, points.MoveReport{Moved: 1, Interrupted: true}, true)

	lines := strings.Split(strings.TrimSuffix(out.String(), "\n"), "\n")
	require.Len(t, lines, 2, out.String())
	assert.Equal(t, "objectmove: INTERRUPTED after the row in flight; run it again to finish", lines[0])
	assert.True(t, strings.HasPrefix(lines[1], "objectmove: done (apply) moved=1 "))
}

func TestADryRunSaysSo(t *testing.T) {
	var out bytes.Buffer
	printReport(&out, points.MoveReport{Moved: 2}, false)

	assert.True(t, strings.HasPrefix(out.String(), "objectmove: done (dry run) moved=2 "), out.String())
}

// ─── The lock ──────────────────────────────────────────────────────────────────

func TestASecondRunIsRefusedWhileTheFirstHoldsTheLock(t *testing.T) {
	pool := testsupport.RequirePool(t)
	ctx := context.Background()

	release, err := lockMove(ctx, pool)
	require.NoError(t, err)

	_, err = lockMove(ctx, pool)
	assert.ErrorIs(t, err, errMoveRunning)

	release()
	again, err := lockMove(ctx, pool)
	require.NoError(t, err, "the lock was not released")
	again()
}
