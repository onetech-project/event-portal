package event

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/internal/event/eventsql"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// The event's brand colour (FR-057, FR-058).

// hexColor is the ONLY accepted shape: `#RRGGBB` or `#RRGGBBAA`.
//
// Validated on the way IN rather than only on the way out, and the frontend
// validates it again before interpolating it into a stylesheet. Two checks
// because they guard different things: this one keeps the column meaningful,
// and that one keeps a tampered value from becoming CSS. Neither makes the
// other redundant — a colour can reach the database from a future surface this
// handler does not own.
var hexColor = regexp.MustCompile(`^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$`)

// SetBrandColor stores an event's colour, or clears it.
//
// nil clears it, and clearing is a real operation rather than an omission: NULL
// means the design system's own palette, which is exactly what a Super Admin's
// unbranded workspace renders in.
//
// The cached event lists are invalidated AFTER THE COMMIT and outside the
// transaction (FR-058, A-27). `events` is an enumerated cacheable surface under
// Principle VII, and this is a new write path to it — the duty is the existing
// one, applied.
func (s *Service) SetBrandColor(ctx context.Context, eventID uuid.UUID, color *string) (*string, error) {
	if color != nil {
		trimmed := strings.TrimSpace(*color)
		if !hexColor.MatchString(trimmed) {
			return nil, apperr.BadRequest(apperr.CodeValidation,
				"Enter a colour as #RRGGBB or #RRGGBBAA.").
				WithData(map[string]string{"brand_primary_color": "Enter a colour as #RRGGBB or #RRGGBBAA."})
		}
		color = &trimmed
	}

	row, err := s.repo.queries.UpdateEventBrandColor(ctx, eventsql.UpdateEventBrandColorParams{
		ID:                eventID,
		BrandPrimaryColor: color,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	if err != nil {
		return nil, fmt.Errorf("set brand colour: %w", err)
	}

	// Both scopes. The colour rides on the event row that the catalogue list and
	// the event's own views both serve from, and there is no cheap way to tell
	// which cached shapes carry it.
	cache.InvalidateAfterCommit(ctx, s.cache, cache.Events(), cache.Event(eventID))
	return row.BrandPrimaryColor, nil
}

// BrandActor is who is setting the colour, as this domain needs it.
//
// Declared here and satisfied in cmd/api, because the actor lives in the `auth`
// domain and Principle II does not let this one import it. Only the event id is
// taken: whether this actor MAY set it was already decided by the authorization
// middleware, and re-deciding it here would be a second, divergent rule.
//
// It returns the acting USER as well as their event. The user is not decoration:
// `uploads.created_by` is a real foreign key, so recording who minted an upload
// credential needs an id, and the audit-column `*string` this domain's other
// handlers use cannot satisfy it.
type BrandActor func(c echo.Context) (eventID, userID uuid.UUID, ok bool)

// BrandUploader is the acting USER, with no event attached.
//
// ═════════════════════════════════════════════════════════════════════════════
// A SEPARATE TYPE BECAUSE A SUPER ADMIN HAS NO EVENT, AND `BrandActor` SAYS
// `ok=false` FOR EXACTLY THAT CASE.
//
// `BrandActor` answers "which event does this staff member administer, and who
// are they" — and for a Super Admin the honest answer to the first half is
// "none", so it reports not-ok and hands back two nil UUIDs. The Super Admin's
// asset routes take the event from the PATH and need only the second half.
//
// Reading `userID` out of a not-ok `BrandActor` was the bug this type exists to
// make unrepresentable: it yielded `uuid.Nil`, which is not a real user, and
// `uploads.created_by` is a foreign key — so every Super Admin upload failed at
// the database with a constraint violation rather than anywhere near the cause.
// ═════════════════════════════════════════════════════════════════════════════
type BrandUploader func(c echo.Context) (userID uuid.UUID, ok bool)

// RegisterBrandRoutes mounts the event's brand colour on the staff surface.
//
// It is `/api/v1/admin/brand`, not `/super-admin/...`: an Admin brands their own
// event, and the event they brand comes from their session rather than from the
// URL — which is what makes it impossible to address another event's branding.
//
// Mount on a NAMED group; `cmd/api/permissions_test.go` derives which routes are
// permissioned from those variable names.
func (h *Handler) RegisterBrandRoutes(g *echo.Group, actor BrandActor) {
	g.PUT("/admin/brand", func(c echo.Context) error {
		eventID, _, ok := actor(c)
		if !ok {
			return apperr.New(http.StatusForbidden, apperr.CodeForbidden,
				"This surface belongs to an event, and your account administers none.")
		}

		var req BrandRequest
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}

		color, err := h.svc.SetBrandColor(c.Request().Context(), eventID, req.BrandPrimaryColor)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, BrandResponse{BrandPrimaryColor: color})
	})
}

// RegisterSuperAdminBrandRoutes mounts the cross-event brand write
// (spec 027 FR-230).
//
// ─────────────────────────────────────────────────────────────────────────────
// A SECOND ROUTE, BECAUSE THE FIRST ONE CANNOT SERVE A SUPER ADMIN.
//
// `PUT /admin/brand` takes its event FROM THE SESSION, which is exactly what
// makes it impossible to address another event's branding — and exactly why a
// Super Admin, who administers no single event, has no way to use it. The event
// detail's Brand tab exists for both roles (FR-230), so the Super Admin's needs
// an explicit `:id`.
//
// The handler is the same `SetBrandColor`, so the validation and the cache
// invalidation after commit (FR-058) are one implementation rather than two.
// ─────────────────────────────────────────────────────────────────────────────
func (h *Handler) RegisterSuperAdminBrandRoutes(g *echo.Group) {
	g.PUT("/events/:id/brand", func(c echo.Context) error {
		eventID, err := pathUUID(c, "id")
		if err != nil {
			return err
		}

		var req BrandRequest
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}

		color, err := h.svc.SetBrandColor(c.Request().Context(), eventID, req.BrandPrimaryColor)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, BrandResponse{BrandPrimaryColor: color})
	})
}

// BrandRequest carries the colour, or null to clear it.
//
// A pointer, because null is MEANINGFUL: it restores the design system's own
// palette. A missing field and an explicit null are treated alike — both mean
// "no colour" — since this endpoint replaces the setting rather than patching it.
type BrandRequest struct {
	BrandPrimaryColor *string `json:"brand_primary_color"`
}

// BrandResponse echoes what is now stored.
type BrandResponse struct {
	BrandPrimaryColor *string `json:"brand_primary_color"`
}
