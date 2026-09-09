package points

import (
	"context"
	"fmt"
	"net/http"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/manjo/ticketing/backend/internal/points/pointssql"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// An event's banner and logo (FR-059 to FR-064).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS IS IN `points` WHEN IT IS THE EVENT'S BRANDING.
//
// It is not, really — the FEATURE belongs to `event`, and `internal/event/assets.go`
// owns it: the authorization, the presign policy, the HTTP surface, the wire
// shape. What lives here is only the `uploads` table, which this domain owns.
// Principle II forbids `event` from importing this repository, so `event`
// declares the interface it needs and cmd/api hands it these methods.
//
// Putting the table work here rather than behind a thin adapter in cmd/api is
// deliberate: the supersede-then-claim ordering and the after-commit object
// removal are real invariants, and cmd/api adapters are the wrong place for
// invariants — nothing tests them there.
// ─────────────────────────────────────────────────────────────────────────────

// ClaimBrandAsset attaches an uploaded object to the event it brands.
//
// Scoped to the type as well as the id, the same as a sale claiming its proofs:
// the ids are opaque UUIDs, so without the type an id belonging to a payment
// proof could be claimed as an event's logo — and that logo is served PUBLICLY.
func (r *Repository) ClaimBrandAsset(ctx context.Context, kind objectstore.Type, eventID, uploadID uuid.UUID, sizeBytes *int64) (int64, error) {
	n, err := r.queries.ClaimUploads(ctx, pointssql.ClaimUploadsParams{
		RefID:         uuid.NullUUID{UUID: eventID, Valid: true},
		FileSizeBytes: sizeBytes,
		Column3:       []uuid.UUID{uploadID},
		TypeID:        int16(kind),
	})
	if err != nil {
		return 0, fmt.Errorf("claim brand asset: %w", err)
	}
	return n, nil
}

// BrandAssetFor returns the event's live asset of that kind, if it has one.
//
// At most one can exist: `uploads_one_live_brand_asset` is a partial unique
// index on (type_id, ref_id) for the brand types. This returns the first row
// rather than asserting the count — the index is the guarantee, and a query
// that re-checked it would be testing Postgres.
func (r *Repository) BrandAssetFor(ctx context.Context, kind objectstore.Type, eventID uuid.UUID) (Upload, bool, error) {
	rows, err := r.queries.GetUploadsFor(ctx, pointssql.GetUploadsForParams{
		TypeID: int16(kind),
		RefID:  uuid.NullUUID{UUID: eventID, Valid: true},
	})
	if err != nil {
		return Upload{}, false, fmt.Errorf("brand asset for event: %w", err)
	}
	if len(rows) == 0 {
		return Upload{}, false, nil
	}
	row := rows[0]
	return Upload{
		ID:            row.ID,
		ObjectKey:     row.ObjectKey,
		Type:          objectstore.Type(row.TypeID),
		RefID:         refOf(row.RefID),
		ContentType:   row.ContentType,
		FileSizeBytes: row.FileSizeBytes,
		CreatedAt:     row.CreatedAt,
	}, true, nil
}

// ReplaceBrandAsset makes an uploaded object the event's banner or logo,
// removing whatever it replaces.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE ORDER OF THE THREE STEPS IS THE WHOLE DESIGN.
//
//  1. DELETE the superseded row, inside the transaction. It has to come first:
//     `uploads_one_live_brand_asset` would refuse the claim while the old row
//     is still live. That is the constraint doing its job, and the fix is to
//     order the statements correctly rather than to drop the index.
//  2. CLAIM the new row, inside the same transaction. Either both happen or
//     neither does — an event whose old banner was deleted and whose new one
//     was not attached has no banner at all, which is worse than either
//     outcome (Principle IV).
//  3. REMOVE the old object, AFTER the commit and outside the transaction. A
//     store round trip inside the transaction is forbidden for the same reason
//     a cache call is: it holds the row locks open across a network hop
//     (Principle IV, Principle XI).
//
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) ReplaceBrandAsset(ctx context.Context, kind objectstore.Type, eventID, uploadID uuid.UUID, sizeBytes *int64) error {
	if kind != objectstore.TypeEventBanner && kind != objectstore.TypeEventLogo {
		return fmt.Errorf("replace brand asset: %w", objectstore.ErrUnknownType)
	}

	return db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		superseded, err := repo.SupersedeBrandAsset(txCtx, kind, eventID)
		if err != nil {
			return err
		}

		claimed, err := repo.ClaimBrandAsset(txCtx, kind, eventID, uploadID, sizeBytes)
		if err != nil {
			return err
		}
		if claimed == 0 {
			// Nothing matched: the id is unknown, belongs to a different upload
			// type, or was already claimed by something else. All three are the
			// caller sending an id that is not theirs to attach, and none of
			// them should roll back as a 500.
			return apperr.New(http.StatusNotFound, apperr.CodeNotFound,
				"That upload could not be found. Upload the image again.")
		}

		// After the commit, never inside it.
		if len(superseded) > 0 && s.proofs != nil && s.proofs.Enabled() {
			db.AfterCommit(txCtx, func(afterCtx context.Context) {
				if err := s.proofs.Remove(afterCtx, superseded...); err != nil {
					// The row is gone, so the object is already unreachable
					// through this system and the orphan sweeper will never see
					// it — it has no row. Worth a line so it is at least
					// visible; not worth failing a save that already committed.
					s.log.WarnContext(afterCtx, "superseded brand asset object not removed",
						"event_id", eventID.String(), "keys", len(superseded),
						"error", err.Error())
				}
			})
		}
		return nil
	})
}
