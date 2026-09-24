package event

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// The event's banner and logo (FR-059 to FR-064).
//
// The colour lives in brand.go on the `events` row, because it IS a column
// there. These are files, and their metadata lives in `uploads` — a table this
// domain does not own. Hence BrandAssets below.

// BrandAssets is the `uploads` table, as this domain needs it.
//
// Declared here and satisfied in cmd/api, because `uploads` belongs to the
// points domain and Principle II forbids importing its repository.
// `cmd/api/architecture_test.go` enforces that.
//
// Note what is NOT behind this interface: minting the credential. That is pure
// object-store work with no table involved, so it stays in this file where the
// rest of the policy for these two asset types lives.
type BrandAssets interface {
	// Record writes the intent row for a minted credential, with no owner yet.
	Record(ctx context.Context, objectKey string, kind objectstore.Type, createdBy uuid.UUID, contentType string) (uuid.UUID, error)

	// Replace makes an upload the event's asset of that kind, deleting whatever
	// it supersedes in the same transaction and that object after the commit. It
	// returns the object key it attached, so nothing has to read it back.
	Replace(ctx context.Context, kind objectstore.Type, eventID, uploadID uuid.UUID, sizeBytes *int64) (string, error)

	// Current returns the object key of the event's live asset of that kind.
	Current(ctx context.Context, kind objectstore.Type, eventID uuid.UUID) (key string, ok bool, err error)

	// CurrentAll returns the event's live assets of every kind, keyed by kind, in
	// ONE read — the detail page's logo and banner. A kind it has none of is
	// absent from the map.
	CurrentAll(ctx context.Context, eventID uuid.UUID) (map[objectstore.Type]string, error)

	// CurrentMany returns the live asset of that kind for each event that has
	// one, keyed by event, in ONE read — the guest listing's banners (spec 032
	// FR-021a). An event with none is absent from the map.
	CurrentMany(ctx context.Context, kind objectstore.Type, eventIDs []uuid.UUID) (map[uuid.UUID]string, error)
}

// BrandLinker produces the signed links a browser reads banners and logos
// through (spec 032 FR-005). Satisfied by *objectstore.BrandLinks — the ONE
// producer of brand links, so no surface of this domain signs on its own.
//
// Link's ok is false, with no error, for a key that is not a brand asset: a
// proof reaching here by any route gets no link (FR-006). Links returns the
// links it could produce and an error naming the ones it could not; a caller
// shows no image for those and logs (FR-011).
type BrandLinker interface {
	Link(ctx context.Context, key string) (url string, ok bool, err error)
	Links(ctx context.Context, keys []string) (map[string]string, error)
}

// WithBrandAssets supplies the uploads-table hop, the store, and the producer of
// brand links.
//
// All are optional and nil means the same thing it means for proofs: brand
// assets cannot be uploaded, reported as such, and are not shown. It must NOT
// mean the event screens fail to load — an unconfigured object store is a
// missing feature, not a broken event.
func (s *Service) WithBrandAssets(assets BrandAssets, store objectstore.Proofs, links BrandLinker) *Service {
	s.brandAssets = assets
	s.brandStore = store
	s.brandLinks = links
	return s
}

// brandKind maps the URL's word to the stored type.
//
// Resolved from a CLOSED set rather than parsed: these are the only two brand
// assets, and an unknown word must be refused rather than reaching PolicyFor to
// be refused there with a message about storage policy that means nothing to
// whoever typed it.
func brandKind(word string) (objectstore.Type, bool) {
	switch strings.ToLower(strings.TrimSpace(word)) {
	case "banner":
		return objectstore.TypeEventBanner, true
	case "logo":
		return objectstore.TypeEventLogo, true
	default:
		return 0, false
	}
}

// MintBrandUpload issues a credential for one banner or logo image.
//
// The intent row is written immediately, with no owner: `ref_id` stays NULL
// until SaveBrandAsset attaches it. An admin who opens the picker, uploads, and
// then closes the dialog leaves exactly that — an unclaimed row and an object,
// both of which the orphan sweeper reaps. Writing the row only on save would
// lose the object instead, permanently and invisibly.
func (s *Service) MintBrandUpload(ctx context.Context, eventID, actorID uuid.UUID, kind objectstore.Type, contentType string) (objectstore.UploadCredential, uuid.UUID, error) {
	if s.brandStore == nil || !s.brandStore.Enabled() || s.brandAssets == nil {
		return objectstore.UploadCredential{}, uuid.Nil, apperr.New(
			http.StatusServiceUnavailable, apperr.CodeObjectStoreUnavailable,
			"Image uploads are not configured. Ask an operator to enable the object store.")
	}

	cred, err := s.brandStore.MintUpload(ctx, objectstore.UploadSpec{
		Type:    kind,
		EventID: eventID,
		// No tenant: a brand asset belongs to the event, and ObjectKey omits the
		// segment rather than writing a zero UUID that would read like a real one.
		ContentType: contentType,
	})
	if err != nil {
		return objectstore.UploadCredential{}, uuid.Nil, brandUploadError(err)
	}

	uploadID, err := s.brandAssets.Record(ctx, cred.Key, kind, actorID, contentType)
	if err != nil {
		return objectstore.UploadCredential{}, uuid.Nil, fmt.Errorf("record brand upload: %w", err)
	}
	return cred, uploadID, nil
}

// SaveBrandAsset attaches an uploaded image to the event, replacing any it has,
// and returns the signed link the console shows it through — "" when no link
// could be made.
//
// The cached event lists are invalidated after the commit, the same duty
// SetBrandColor carries and for the same reason: `events` is an enumerated
// cacheable surface under Principle VII and this is a write path to it.
//
// Once Replace has committed, the save HAS happened. Nothing after it — the
// cache header, the link — may turn it into an error: the organiser would be
// told an upload failed that is already live, and upload it again.
func (s *Service) SaveBrandAsset(ctx context.Context, eventID, uploadID uuid.UUID, kind objectstore.Type, sizeBytes *int64) (string, error) {
	if s.brandAssets == nil {
		return "", apperr.New(http.StatusServiceUnavailable, apperr.CodeObjectStoreUnavailable,
			"Image uploads are not configured.")
	}
	key, err := s.brandAssets.Replace(ctx, kind, eventID, uploadID, sizeBytes)
	if err != nil {
		return "", err
	}
	cache.InvalidateAfterCommit(ctx, s.cache, cache.Events(), cache.Event(eventID))
	s.setBrandCacheControl(ctx, eventID, key)
	url, _ := s.brandLink(ctx, eventID, key)
	return url, nil
}

// setBrandCacheControl gives the file just attached its long Cache-Control
// (spec 031 FR-008b; spec 032 research R21), so a browser holding its reused
// signed link keeps the image rather than downloading it again.
//
// HERE, because nowhere else ever did it. The header was set only when a file
// was VERIFIED, and verification starts only from a store notification — which
// brand files deliberately never get. So no banner or logo ever carried it.
// Saving happens only after the browser's upload succeeded ("a failed push must
// not be claimed", lib/event/upload-brand-asset.ts), so the file exists; and
// Replace has committed, so this store call sits inside no transaction.
//
// An optimisation, never a failure: a store that refuses it, or cannot set
// metadata at all, costs a browser its cached copy and nothing else.
func (s *Service) setBrandCacheControl(ctx context.Context, eventID uuid.UUID, key string) {
	setter, ok := s.brandStore.(objectstore.CacheControlSetter)
	if !ok {
		return
	}
	if err := setter.SetCacheControl(ctx, key, objectstore.BrandCacheControl); err != nil {
		s.log.WarnContext(ctx, "brand asset cache-control not set",
			"event_id", eventID.String(), "error", err.Error())
	}
}

// BrandAssetURL returns the signed link a browser reads the event's asset of
// that kind through, or false when it has none.
//
// SIGNED, not public (spec 032 FR-001): no folder of the bucket is readable
// without a signature. The link is reused for days (FR-012) so a browser keeps
// the image cached, and BrandLinks refuses anything that is not a brand asset, so
// a proof key reaching here by any route yields no link (FR-006).
//
// Which object is the event's asset is read fresh, every call: that lookup is
// never cached (spec 031 FR-003), so a replaced logo is served on the next read.
//
// A lookup that fails is an error — the question could not be answered. A link
// that cannot be signed is "no image", as it is on the guest pages (FR-011).
func (s *Service) BrandAssetURL(ctx context.Context, eventID uuid.UUID, kind objectstore.Type) (string, bool, error) {
	if s.brandAssets == nil || s.brandLinks == nil {
		return "", false, nil
	}
	key, ok, err := s.brandAssets.Current(ctx, kind, eventID)
	if err != nil || !ok {
		return "", false, err
	}
	url, ok := s.brandLink(ctx, eventID, key)
	return url, ok, nil
}

// brandLink signs one brand key. ok is false when there is no producer, the key
// is not a brand asset, or signing failed — the last logged, never returned: no
// caller may fail over an image it can do without (spec 032 FR-011).
func (s *Service) brandLink(ctx context.Context, eventID uuid.UUID, key string) (string, bool) {
	if s.brandLinks == nil {
		return "", false
	}
	url, ok, err := s.brandLinks.Link(ctx, key)
	if err != nil {
		s.log.WarnContext(ctx, "event brand image could not be signed",
			"event_id", eventID.String(), "error", err.Error())
		return "", false
	}
	return url, ok
}

// brandUploadError turns a store refusal into something an admin can act on.
func brandUploadError(err error) error {
	switch {
	case errors.Is(err, objectstore.ErrUnsupportedContentType):
		return apperr.BadRequest(apperr.CodeValidation,
			"Upload a JPEG or PNG image.")
	case errors.Is(err, objectstore.ErrDisabled):
		return apperr.New(http.StatusServiceUnavailable, apperr.CodeObjectStoreUnavailable,
			"Image uploads are not configured.")
	default:
		return fmt.Errorf("mint brand upload: %w", err)
	}
}

// RegisterAssetRoutes mounts the event's brand images on the staff surface.
//
// `/admin/brand/...`, beside the colour, and the event comes from the SESSION
// rather than the URL — which is what makes it impossible to address another
// event's branding.
//
// Mount on a NAMED group; cmd/api/permissions_test.go derives which routes are
// permissioned from those variable names.
func (h *Handler) RegisterAssetRoutes(g *echo.Group, actor BrandActor) {
	g.POST("/admin/brand/:kind/upload", func(c echo.Context) error {
		eventID, actorID, kind, err := brandTarget(c, actor)
		if err != nil {
			return err
		}

		var req BrandUploadRequest
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}

		cred, uploadID, err := h.svc.MintBrandUpload(
			c.Request().Context(), eventID, actorID, kind, req.ContentType)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, BrandUploadResponse{
			UploadID:  uploadID,
			URL:       cred.URL,
			Fields:    cred.Fields,
			ExpiresAt: cred.ExpiresAt,
			MaxBytes:  objectstore.MaxProofBytes,
		})
	})

	g.PUT("/admin/brand/:kind", func(c echo.Context) error {
		eventID, _, kind, err := brandTarget(c, actor)
		if err != nil {
			return err
		}

		var req BrandAssetRequest
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}
		if req.UploadID == uuid.Nil {
			return apperr.BadRequest(apperr.CodeValidation, "Upload an image first.")
		}

		url, err := h.svc.SaveBrandAsset(
			c.Request().Context(), eventID, req.UploadID, kind, req.SizeBytes)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, brandAssetResponse(url))
	})

	g.GET("/admin/brand/:kind", func(c echo.Context) error {
		eventID, _, kind, err := brandTarget(c, actor)
		if err != nil {
			return err
		}
		url, _, err := h.svc.BrandAssetURL(c.Request().Context(), eventID, kind)
		if err != nil {
			return err
		}
		// An event with no logo yet is a 200 with a null URL, not a 404: the
		// caller asked what the branding is, and "none" is an answer.
		return httpx.Respond(c, http.StatusOK, brandAssetResponse(url))
	})
}

// RegisterSuperAdminAssetRoutes mounts the same two writes for a Super Admin,
// taking the event from the PATH (spec 027 FR-252, FR-253).
//
// ═════════════════════════════════════════════════════════════════════════════
// A SECOND MOUNT POINT, NOT A WIDENING OF THE FIRST.
//
// `RegisterAssetRoutes` above reads the event from the SESSION, and that is
// exactly what makes it impossible to address another event's branding from the
// Admin workspace. It is left untouched.
//
// The Super Admin operates ACROSS events and has no event in their session, so
// theirs reads `:id`. That is not a weaker rule — it is a different one, held by
// a different role, and `cmd/api/permissions_test.go` checks both directions so
// neither mount can exist without its seed.
//
// Until this existed the Super Admin could upload NEITHER kind: their only brand
// route sets the colour. The event form's banner dropzone and the Others tab's
// logo upload had nothing behind them on the workspace that creates events.
// ═════════════════════════════════════════════════════════════════════════════
//
// GET WAS DELIBERATELY ABSENT, ON A REASON THAT WAS FALSE, AND IS NOW HERE.
//
// The claim was that the event record the detail page already loads carries
// `banner_object_key` and `logo_object_key`. It does not: those columns exist on
// `events` and are SELECTed by the generated queries, but nothing writes them
// and `EventAdminView` exposes neither. The live asset is the `uploads` row
// `BrandAssetFor` resolves, and `banner_url` on the payload is the old verbatim
// text column rather than the uploaded object.
//
// So a Super Admin could upload a logo and had no way to see the one already
// there. The event Admin has had its counterpart since 000019; the two now
// answer alike.
//
// Mount on a NAMED group; cmd/api/permissions_test.go derives which routes are
// permissioned from those variable names.
func (h *Handler) RegisterSuperAdminAssetRoutes(g *echo.Group, uploader BrandUploader) {
	g.POST("/events/:id/brand/:kind/upload", func(c echo.Context) error {
		eventID, kind, err := superAdminBrandTarget(c)
		if err != nil {
			return err
		}
		// The ACTOR is still the session's — who uploaded, recorded on the
		// upload row. Only the EVENT comes from the path.
		//
		// REFUSED IF THERE IS NO ACTOR, rather than falling through with a nil
		// id: `uploads.created_by` is a foreign key, so a nil one fails at the
		// database as a constraint violation — a 500 that names a table, nowhere
		// near the session that was actually missing.
		actorID, ok := uploader(c)
		if !ok {
			return apperr.New(http.StatusForbidden, apperr.CodeForbidden,
				"There is no signed-in account to record this upload against.")
		}

		var req BrandUploadRequest
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}

		cred, uploadID, err := h.svc.MintBrandUpload(
			c.Request().Context(), eventID, actorID, kind, req.ContentType)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, BrandUploadResponse{
			UploadID:  uploadID,
			URL:       cred.URL,
			Fields:    cred.Fields,
			ExpiresAt: cred.ExpiresAt,
			MaxBytes:  objectstore.MaxProofBytes,
		})
	})

	g.PUT("/events/:id/brand/:kind", func(c echo.Context) error {
		eventID, kind, err := superAdminBrandTarget(c)
		if err != nil {
			return err
		}

		var req BrandAssetRequest
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}
		if req.UploadID == uuid.Nil {
			return apperr.BadRequest(apperr.CodeValidation, "Upload an image first.")
		}

		url, err := h.svc.SaveBrandAsset(
			c.Request().Context(), eventID, req.UploadID, kind, req.SizeBytes)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, brandAssetResponse(url))
	})

	g.GET("/events/:id/brand/:kind", func(c echo.Context) error {
		eventID, kind, err := superAdminBrandTarget(c)
		if err != nil {
			return err
		}
		url, _, err := h.svc.BrandAssetURL(c.Request().Context(), eventID, kind)
		if err != nil {
			return err
		}
		// An event with no logo yet is a 200 with a null URL, not a 404: the
		// caller asked what the branding is, and "none" is an answer. Same as
		// the Admin's, deliberately — two surfaces answering one question must
		// not disagree about what "no image" looks like.
		return httpx.Respond(c, http.StatusOK, brandAssetResponse(url))
	})
}

// superAdminBrandTarget resolves the event from the PATH and the asset kind.
//
// The refusals mirror `brandTarget`'s so the two surfaces answer alike: an
// unknown kind is NOT FOUND rather than a validation error, because "banner" and
// "logo" are the only two things that exist at that address.
func superAdminBrandTarget(c echo.Context) (uuid.UUID, objectstore.Type, error) {
	eventID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return uuid.Nil, 0, apperr.Wrap(err, http.StatusBadRequest,
			apperr.CodeValidation, "id must be a UUID.")
	}
	kind, ok := brandKind(c.Param("kind"))
	if !ok {
		return uuid.Nil, 0, apperr.NotFound(apperr.CodeNotFound,
			"There is no such brand image. Use 'banner' or 'logo'.")
	}
	return eventID, kind, nil
}

// brandTarget resolves the acting admin's event and the asset kind from the URL.
func brandTarget(c echo.Context, actor BrandActor) (uuid.UUID, uuid.UUID, objectstore.Type, error) {
	eventID, actorID, ok := actor(c)
	if !ok {
		return uuid.Nil, uuid.Nil, 0, apperr.New(http.StatusForbidden, apperr.CodeForbidden,
			"This surface belongs to an event, and your account administers none.")
	}
	kind, ok := brandKind(c.Param("kind"))
	if !ok {
		return uuid.Nil, uuid.Nil, 0, apperr.NotFound(apperr.CodeNotFound,
			"There is no such brand image. Use 'banner' or 'logo'.")
	}
	return eventID, actorID, kind, nil
}

// BrandUploadRequest asks for a credential to upload one image.
type BrandUploadRequest struct {
	ContentType string `json:"content_type"`
}

// BrandUploadResponse is what the browser needs to perform the upload.
type BrandUploadResponse struct {
	UploadID  uuid.UUID         `json:"upload_id"`
	URL       string            `json:"url"`
	Fields    map[string]string `json:"fields"`
	ExpiresAt time.Time         `json:"expires_at"`
	MaxBytes  int64             `json:"max_bytes"`
}

// BrandAssetRequest attaches a completed upload to the event.
type BrandAssetRequest struct {
	UploadID uuid.UUID `json:"upload_id"`
	// SizeBytes as the STORE reported it, not as the browser claims. Recorded
	// so an over-limit object that somehow landed is visible to an audit.
	SizeBytes *int64 `json:"size_bytes"`
}

// BrandAssetResponse is the address the asset is served from, or null.
//
// A POINTER, so "no image" is JSON `null` and never `""`
// (contracts/http-payloads.md: "`url` is a signed link, or `null`").
//
// A plain string encodes the absent case as the empty string, which reads as an
// ANSWER to a client rather than as nothing: `view.url ?? null` keeps `""`,
// which is falsy but not nullish, so a caller chaining a fallback —
// `bannerPreviewUrl ?? event?.banner_url` — short-circuits on it and renders no
// image at all. The three readers of this payload had disagreed about it, one
// guarding with `||` and two with `??`, which is the tell that the shape was
// making them guess.
type BrandAssetResponse struct {
	URL *string `json:"url"`
}

// brandAssetResponse answers with a link, or with null when there is none.
func brandAssetResponse(url string) BrandAssetResponse {
	if url == "" {
		return BrandAssetResponse{}
	}
	return BrandAssetResponse{URL: &url}
}
