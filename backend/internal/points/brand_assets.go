package points

import (
	"context"
	"errors"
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

// ClaimBrandAsset attaches an uploaded object to the event it brands and
// returns its key. ok is false when nothing matched.
//
// Scoped to the type as well as the id, the same as a sale claiming its proofs:
// the ids are opaque UUIDs, so without the type an id belonging to a payment
// proof could be claimed as an event's logo — and that logo is served PUBLICLY.
func (r *Repository) ClaimBrandAsset(ctx context.Context, kind objectstore.Type, eventID, uploadID uuid.UUID, sizeBytes *int64) (key string, ok bool, err error) {
	key, err = r.queries.ClaimBrandUpload(ctx, pointssql.ClaimBrandUploadParams{
		RefID:         uuid.NullUUID{UUID: eventID, Valid: true},
		FileSizeBytes: sizeBytes,
		ID:            uploadID,
		TypeID:        int16(kind),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("claim brand asset: %w", err)
	}
	return key, true, nil
}

// BrandAssetsFor returns the live asset of that kind for each of eventIDs that
// has one, keyed by event, in ONE read (spec 032 FR-021a). An event with none is
// absent from the map. An empty slice asks nothing.
func (r *Repository) BrandAssetsFor(ctx context.Context, kind objectstore.Type, eventIDs []uuid.UUID) (map[uuid.UUID]string, error) {
	out := make(map[uuid.UUID]string, len(eventIDs))
	if len(eventIDs) == 0 {
		return out, nil
	}
	rows, err := r.queries.GetBrandAssetsForRefs(ctx, pointssql.GetBrandAssetsForRefsParams{
		TypeID: int16(kind),
		RefIds: eventIDs,
	})
	if err != nil {
		return nil, fmt.Errorf("brand assets for events: %w", err)
	}
	for _, row := range rows {
		if row.RefID.Valid {
			out[row.RefID.UUID] = row.ObjectKey
		}
	}
	return out, nil
}

// BrandAssetsOf returns the event's live brand assets, keyed by kind, in ONE
// read — its detail page's logo and banner. A kind it has none of is absent.
func (r *Repository) BrandAssetsOf(ctx context.Context, eventID uuid.UUID) (map[objectstore.Type]string, error) {
	rows, err := r.queries.GetBrandAssetsForRef(ctx, pointssql.GetBrandAssetsForRefParams{
		RefID:   uuid.NullUUID{UUID: eventID, Valid: true},
		TypeIds: []int16{int16(objectstore.TypeEventBanner), int16(objectstore.TypeEventLogo)},
	})
	if err != nil {
		return nil, fmt.Errorf("brand assets of event: %w", err)
	}
	out := make(map[objectstore.Type]string, len(rows))
	for _, row := range rows {
		out[objectstore.Type(row.TypeID)] = row.ObjectKey
	}
	return out, nil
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
// removing whatever it replaces, and returns the key of the object it attached.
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
func (s *Service) ReplaceBrandAsset(ctx context.Context, kind objectstore.Type, eventID, uploadID uuid.UUID, sizeBytes *int64) (string, error) {
	if kind != objectstore.TypeEventBanner && kind != objectstore.TypeEventLogo {
		return "", fmt.Errorf("replace brand asset: %w", objectstore.ErrUnknownType)
	}

	var attached string
	err := db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		superseded, err := repo.SupersedeBrandAsset(txCtx, kind, eventID)
		if err != nil {
			return err
		}

		key, claimed, err := repo.ClaimBrandAsset(txCtx, kind, eventID, uploadID, sizeBytes)
		if err != nil {
			return err
		}
		if !claimed {
			// Nothing matched: the id is unknown, belongs to a different upload
			// type, or was already claimed by something else. All three are the
			// caller sending an id that is not theirs to attach, and none of
			// them should roll back as a 500.
			return apperr.New(http.StatusNotFound, apperr.CodeNotFound,
				"That upload could not be found. Upload the image again.")
		}
		attached = key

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
	if err != nil {
		return "", err
	}
	return attached, nil
}
