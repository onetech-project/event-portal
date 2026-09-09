package ticket

import (
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"

	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// Handler exposes the ticket domain over HTTP.
type Handler struct {
	svc *Service
}

// NewHandler builds the ticket HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// RegisterAdminRoutes mounts the door-side endpoints. The caller applies the JWT
// middleware to the group.
//
// POST /admin/tickets/:code/use is a deliberate, documented addition to PRD §1.5's
// locked API list (see specs/003 contracts/api.md): validate must stay
// side-effect-free because the same code is routinely scanned more than once at a
// door, so the irreversible ACTIVE -> USED transition needs its own endpoint.
func (h *Handler) RegisterAdminRoutes(g *echo.Group) {
	g.POST("/tickets/validate", h.validate)
	g.POST("/tickets/:code/use", h.markUsed)
}

// GateActor is who is admitting, as this domain needs them.
//
// Declared here and satisfied in cmd/api, because the actor lives in the `auth`
// domain and Principle II does not let this one import it. Only the event id is
// taken: whether this account MAY admit was already settled by the
// authorization middleware, and re-deciding it here would be a second,
// divergent rule.
type GateActor func(c echo.Context) (uuid.UUID, bool)

// RegisterGateRoutes mounts the gate keeper's admission surface (FR-141).
//
// `/gate/tickets/:code/use` is a SEPARATE route from the Super Admin's
// `/admin/tickets/:code/use`, not the same one reached by a second role. They
// enforce different things — this one is confined to the actor's own event —
// and one route serving both would mean the scoping depended on which token
// arrived, which is exactly the kind of rule that gets lost in a refactor.
//
// Mount on a NAMED group; cmd/api/permissions_test.go derives which routes are
// permissioned from those variable names.
func (h *Handler) RegisterGateRoutes(g *echo.Group, actor GateActor) {
	// The READ the status screen renders (FR-151). Separate from the write
	// below on purpose: a page that admitted on load would let a refresh, a
	// prefetch or a restored tab admit a holder nobody scanned.
	g.GET("/gate/tickets/:code", func(c echo.Context) error {
		eventID, ok := actor(c)
		if !ok {
			return apperr.New(http.StatusForbidden, apperr.CodeForbidden,
				"This surface belongs to an event, and your account is bound to none.")
		}

		found, err := h.svc.LookupAtGate(c.Request().Context(), c.Param("code"), eventID)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, found)
	})

	g.POST("/gate/tickets/:code/use", func(c echo.Context) error {
		eventID, ok := actor(c)
		if !ok {
			return apperr.New(http.StatusForbidden, apperr.CodeForbidden,
				"This surface belongs to an event, and your account is bound to none.")
		}

		resp, err := h.svc.MarkUsedAtGate(c.Request().Context(), c.Param("code"), eventID)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, resp)
	})
}

// There is no public ticket route (FR-140, spec 027).
//
// `GET /tickets/:code` used to live here, unauthenticated and rate limited, and
// served the `/tickets/:code` page. Both were removed together: a visitor may
// not validate their own ticket, and leaving the endpoint would have kept
// exactly that capability with no caller and no UI.
//
// Nothing else depended on it — the QR encodes the bare ticket code, not a URL,
// so the e-ticket email and the PDF were unaffected.

func (h *Handler) validate(c echo.Context) error {
	var req ValidateRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}
	if strings.TrimSpace(req.Code) == "" {
		return apperr.BadRequest(apperr.CodeValidation, "code is required.")
	}

	result, err := h.svc.Validate(c.Request().Context(), req.Code)
	if err != nil {
		return err
	}
	// Always 200: Valid, Already Used, and Invalid are all normal answers at a
	// door, and the scanner UI branches on `result`, not on the status code.
	return httpx.Respond(c, http.StatusOK, result)
}

func (h *Handler) markUsed(c echo.Context) error {
	resp, err := h.svc.MarkUsed(c.Request().Context(), c.Param("code"))
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, resp)
}
