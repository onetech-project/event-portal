package points

import (
	"context"
	"fmt"
	"time"
)

// Sweeper deletes upload rows nothing ever claimed, and their objects with them.
//
// A credential is minted before the object exists and before the change that
// justifies it is saved: the row lands with `ref_id` NULL and stays that way
// until a sale claims its proofs or an admin saves a brand asset. Every
// abandoned form therefore leaves a row and, if the browser got as far as the
// PUT, an object. Nothing else reaps them — `ref_id IS NULL` makes them
// invisible to every surface, which is exactly why they would otherwise
// accumulate silently and forever.
//
// It is shaped after payment.Sweeper for the same reason that one is a ticker:
// the MVP rules out a scheduler, and a ticker is the honest amount of machinery
// for a job this small.
type Sweeper struct {
	svc      *Service
	interval time.Duration

	// orphanAge is how long a row may stay unclaimed before it is rubbish.
	//
	// It is NOT the credential TTL and must not be tuned down to it. The
	// credential expiring only means no NEW object can land; a cashier who
	// uploaded a proof at minute 9 and is still filling in the amount at minute
	// 20 has a live, legitimate, unclaimed row. This has to outlast the form,
	// not the upload — deleting a row out from under an open form turns a valid
	// sale into "proof missing" at submit.
	orphanAge time.Duration
}

// NewSweeper builds the orphan-upload sweeper.
func NewSweeper(svc *Service, interval, orphanAge time.Duration) *Sweeper {
	return &Sweeper{svc: svc, interval: interval, orphanAge: orphanAge}
}

// Run sweeps until ctx is cancelled. Meant to be started in its own goroutine
// and stopped by cancelling that context during shutdown.
func (s *Sweeper) Run(ctx context.Context) {
	ticker := time.NewTicker(s.interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.sweepOnce(ctx)
		}
	}
}

func (s *Sweeper) sweepOnce(ctx context.Context) {
	removed, err := s.svc.SweepOrphanUploads(ctx, s.orphanAge)
	if err != nil {
		s.svc.log.ErrorContext(ctx, "orphan upload sweep failed", "error", err.Error())
		return
	}
	if removed > 0 {
		// Only when something happened: a quiet sweep on every tick would drown
		// the log, the same reasoning as the payment sweeper's.
		s.svc.log.InfoContext(ctx, "orphan upload sweep completed", "uploads_removed", removed)
	}
}

// SweepOrphanUploads deletes unclaimed upload rows older than age and then the
// objects they named. Returns how many rows went.
//
// The object store is best-effort BY DESIGN. If Remove fails the rows are
// already gone and this reports success, because the alternative — refusing, so
// the next sweep retries — would re-delete nothing (the rows are committed) and
// simply log the same failure forever. A store outage must not stop the table
// from being reaped; the leftover objects are unreferenced bytes, and a bucket
// with listing disabled makes them unreachable rather than merely unlisted.
func (s *Service) SweepOrphanUploads(ctx context.Context, age time.Duration) (int, error) {
	keys, err := s.repo.DeleteOrphanUploads(ctx, time.Now().Add(-age))
	if err != nil {
		return 0, fmt.Errorf("sweep orphan uploads: %w", err)
	}
	if len(keys) == 0 {
		return 0, nil
	}

	if s.proofs != nil && s.proofs.Enabled() {
		if err := s.proofs.Remove(ctx, keys...); err != nil {
			s.log.WarnContext(ctx, "orphan upload rows deleted but their objects remain",
				"keys", len(keys), "error", err.Error())
		}
	}
	return len(keys), nil
}

// ScanSweeper drains the upload-verification queue (FR-156, FR-157).
//
// A SECOND sweeper in this domain rather than more work inside the first, and
// the reason is their cadences: the orphan sweep runs on an hours-long
// retention window, while a landed object should be checked within a minute of
// arriving. Folding them together would mean picking one interval and being
// wrong for the other job.
//
// Shaped after the orphan sweeper above, which is shaped after payment's.
type ScanSweeper struct {
	svc      *Service
	interval time.Duration
}

// NewScanSweeper builds the verification worker.
func NewScanSweeper(svc *Service, interval time.Duration) *ScanSweeper {
	return &ScanSweeper{svc: svc, interval: interval}
}

// Run scans until the context is cancelled.
func (s *ScanSweeper) Run(ctx context.Context) {
	ticker := time.NewTicker(s.interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.scanOnce(ctx)
		}
	}
}

func (s *ScanSweeper) scanOnce(ctx context.Context) {
	settled, err := s.svc.VerifyLandedUploads(ctx)
	if err != nil {
		s.svc.log.ErrorContext(ctx, "upload scan failed", "error", err.Error())
		return
	}
	// Only when there was something to do — a quiet sweep every minute would
	// drown the log, the same reason the orphan sweep stays silent.
	if settled > 0 {
		s.svc.log.InfoContext(ctx, "upload scan completed", "uploads_settled", settled)
	}
}
