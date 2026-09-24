package points

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// scanBatchSize bounds one sweep, so a backlog drains over successive ticks
// rather than in one long pass that delays its own next tick.
const scanBatchSize = 50

// ErrNotAnImage is what a rejected upload's bytes amounted to.
var ErrNotAnImage = errors.New("points: object is not an accepted image")

// RecordUploadLanded enqueues an object the store has reported (FR-157).
//
// Reports whether anything was enqueued. False is the ORDINARY case rather than
// a failure: a store may notify about a key we never minted, and may redeliver
// one already verified. Both must be quiet.
func (s *Service) RecordUploadLanded(
	ctx context.Context, key string, at time.Time, size *int64,
) (bool, error) {
	return s.repo.MarkUploadLanded(ctx, key, at, size)
}

// VerifyLandedUploads checks a batch of landed objects against their declared
// type and returns how many it settled (FR-156).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHAT THIS CLOSES.
//
// The upload policy pins `Content-Type` to a value the CLIENT chose when it
// asked for a credential. A browser tells the truth; a script sending
// `image/jpeg` and a zip archive satisfies every check that existed before
// this. Reading the first bytes of what actually landed is the only way to know.
//
// A rejection REMOVES the object and keeps the row. That order matters and is
// the reverse of the orphan sweeper's, for the opposite reason: here the row is
// the evidence, and deleting it would erase the only record that something was
// uploaded and refused.
//
// A rejected proof may already be cited by a recorded sale — the browser
// uploads and records in one confirmation, and the store's notification can
// arrive after both. The sale is deliberately NOT touched: a sale is a
// financial record, and unwinding one because its evidence turned out to be a
// zip archive is a decision for a person. The row's `scan_state` is what makes
// it findable.
// ─────────────────────────────────────────────────────────────────────────────
//
// One bad object never strands the batch. Every per-upload failure is logged
// and skipped, and the next tick retries it — the same rule the order-expiry
// sweeper states for a bad order.
func (s *Service) VerifyLandedUploads(ctx context.Context) (int, error) {
	if s.proofs == nil || !s.proofs.Enabled() {
		// Not an error, and not a rejection either. With no store there is
		// nothing to read, and marking the backlog rejected on the strength of
		// a missing configuration would destroy evidence over a deployment
		// mistake.
		return 0, nil
	}

	pending, err := s.repo.UploadsPendingScan(ctx, scanBatchSize)
	if err != nil {
		return 0, err
	}

	settled := 0
	for _, upload := range pending {
		prefix, err := s.proofs.ReadPrefix(ctx, upload.ObjectKey, objectstore.SniffLength)
		if err != nil {
			// Left PENDING on purpose. A store that is briefly unreachable is
			// not evidence about the file, and marking it either way would turn
			// a network blip into a verdict.
			s.log.ErrorContext(ctx, "upload scan could not read object",
				"upload_id", upload.ID, "error", err.Error())
			continue
		}

		actual := objectstore.SniffContentType(prefix)
		if actual == upload.ContentType {
			if err := s.repo.MarkUploadVerified(ctx, upload.ID, time.Now()); err != nil {
				s.log.ErrorContext(ctx, "upload verify failed",
					"upload_id", upload.ID, "error", err.Error())
				continue
			}
			s.cacheBrandAsset(ctx, upload)
			settled++
			continue
		}

		reason := fmt.Sprintf("declared %s, bytes are %s", upload.ContentType, describe(actual))
		// The object goes FIRST, then the verdict. If the removal fails the row
		// stays pending and the next tick tries again; if the order were
		// reversed a failed removal would leave a rejected row whose object
		// lives on, and nothing would ever look at it again.
		if err := s.proofs.Remove(ctx, upload.ObjectKey); err != nil {
			s.log.ErrorContext(ctx, "rejected upload could not be removed",
				"upload_id", upload.ID, "error", err.Error())
			continue
		}
		if err := s.repo.MarkUploadRejected(ctx, upload.ID, time.Now(), reason); err != nil {
			s.log.ErrorContext(ctx, "upload rejection could not be recorded",
				"upload_id", upload.ID, "error", err.Error())
			continue
		}
		// WARN, not Info. Every rejection is either an attack or a broken
		// client, and both are worth someone's attention.
		s.log.WarnContext(ctx, "upload rejected: bytes do not match declared type",
			"upload_id", upload.ID, "reason", reason)
		settled++
	}
	return settled, nil
}

// cacheBrandAsset makes a verified brand object long-lived in browsers
// (spec 031 FR-008b).
//
// HERE, rather than at upload, because the upload credential is a presigned POST
// policy and minio-go's PostPolicy cannot express Cache-Control — the header can
// only be written server-side. This is the one place that already knows an
// object has landed AND is what it claimed to be, so attaching it costs one more
// call on a path that exists.
//
// ONLY BRAND ASSETS. Their signed links are reused for days (spec 032 FR-012),
// so the same address is requested again and the browser can keep the bytes; a
// payment proof's link is signed per read and wants no caching whatever.
//
// NOT THE ONLY PLACE ANY MORE. Brand files are deliberately not registered for
// store notifications, so they rarely reach this sweep at all; spec 032 sets the
// header when an admin saves the asset (event.Service.SaveBrandAsset), and the
// one-time move sets it on every brand file it carries. This stays because it is
// idempotent and still right on a deployment that does notify for brand files.
//
// Nothing here may fail the sweep. The header is a hint: an object without one
// is served correctly and merely refetched, so a failure is logged and the
// upload stays verified. The sweep is also asynchronous, so a logo may be served
// without it for up to one scan interval — which is a cache hint arriving late,
// not a correctness problem.
func (s *Service) cacheBrandAsset(ctx context.Context, upload PendingScan) {
	// WHICH objects these are is decided by the KEY, not by a type column on the
	// row. The key's folder is the one place that says what an object is, and
	// `objectstore.go` is explicit that a row must never state a second, drifting
	// answer. A shared link means brand asset; nothing else gets one.
	visibility, err := objectstore.VisibilityOfKey(upload.ObjectKey)
	if err != nil || visibility != objectstore.SharedRead {
		return
	}
	// An optional interface: a store that cannot set metadata simply stores no
	// header. NoOp and the test fakes do not implement it, by design.
	setter, ok := s.proofs.(objectstore.CacheControlSetter)
	if !ok {
		return
	}
	if err := setter.SetCacheControl(ctx, upload.ObjectKey, objectstore.BrandCacheControl); err != nil {
		s.log.WarnContext(ctx, "brand asset cache-control not set",
			"upload_id", upload.ID, "error", err.Error())
	}
}

// describe names what the bytes turned out to be, for the stored reason.
//
// "not a recognised image" rather than "" — the reason is read by a person
// looking at a refused upload, and an empty string there says nothing.
func describe(sniffed string) string {
	if sniffed == "" {
		return "not a recognised image"
	}
	return sniffed
}
