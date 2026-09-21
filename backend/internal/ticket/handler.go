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
	// admitter resolves WHO is admitting on the Super Admin's cross-event route.
	// Nil until WithAdmitter is called, and a nil resolver records no scanner
	// rather than refusing the admission — see markUsed.
	admitter Admitter
}

// NewHandler builds the ticket HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// WithAdmitter supplies the resolver for the Super Admin's admission route.
//
// Separate from NewHandler and from GateActor because this route had NO actor at
// all until spec 027 FR-268: it was mounted plainly and never consulted the echo
// context. Threading it through the constructor would have made every existing
// caller name a resolver for a capability most of them do not use.
func (h *Handler) WithAdmitter(a Admitter) *Handler {
	h.admitter = a
	return h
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

// Admitter is WHO is admitting, for the routes that record it (spec 027 FR-268).
//
// Declared here and satisfied in cmd/api, because the actor lives in the `auth`
// domain and Principle II does not let this one import it —
// cmd/api/architecture_test.go fails the build if it tries.
//
// THE USER ID MUST COME FROM THE CREDENTIAL, NEVER FROM THE REQUEST. The cheaper
// route — a `validated_by` field in the POST body — would let any caller holding
// the route's permission record somebody else as the scanner. This is an audit
// fact about who acted, so its only honest source is the session that authorised
// the action.
type Admitter func(c echo.Context) (uuid.UUID, bool)

// GateActor is who is admitting at a gate, as this domain needs them.
//
// Declared here and satisfied in cmd/api, because the actor lives in the `auth`
// domain and Principle II does not let this one import it.
//
// IT NOW YIELDS THE USER ID AS WELL AS THE EVENT, and the original reasoning is
// narrowed rather than reversed. The comment here used to say only the event was
// taken because "whether this account MAY admit was already settled by the
// authorization middleware". That is still true, and still about AUTHORIZATION —
// this resolver decides nothing about permission. FR-268 needs the same actor for
// RECORDING, which the middleware does not do and cannot be asked to.
type GateActor func(c echo.Context) (eventID uuid.UUID, userID uuid.UUID, ok bool)

// RegisterGateRoutes mounts the gate keeper's admission surface (FR-141).
//
// `/gate-keeper/tickets/:code/use` is a SEPARATE route from the Super Admin's
// `/admin/tickets/:code/use`, not the same one reached by a second role. They
// enforce different things — this one is confined to the actor's own event —
// and one route serving both would mean the scoping depended on which token
// arrived, which is exactly the kind of rule that gets lost in a refactor.
//
// Mount on a NAMED group; cmd/api/permissions_test.go derives which routes are
// permissioned from those variable names.
//
// THE PREFIX MATCHES THE WORKSPACE'S URL, and it did not always. These were
// `/gate/...` while the screens are `/gate-keeper/...` — the one workspace of
// five whose API and address disagreed, and the reason spec 030 had to warn
// that a path built from a workspace name works in four places and 404s in the
// fifth. Migration 000060 renamed them so the exception is gone rather than
// documented; do not reintroduce a short form.
func (h *Handler) RegisterGateRoutes(g *echo.Group, actor GateActor) {
	// The READ the status screen renders (FR-151). Separate from the write
	// below on purpose: a page that admitted on load would let a refresh, a
	// prefetch or a restored tab admit a holder nobody scanned.
	g.GET("/gate-keeper/tickets/:code", func(c echo.Context) error {
		// The read needs the event to scope itself and has no use for the user:
		// it records nothing. Discarding the id here rather than resolving a
		// second, narrower actor keeps ONE resolver for this surface.
		eventID, _, ok := actor(c)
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

	g.POST("/gate-keeper/tickets/:code/use", func(c echo.Context) error {
		eventID, userID, ok := actor(c)
		if !ok {
			return apperr.New(http.StatusForbidden, apperr.CodeForbidden,
				"This surface belongs to an event, and your account is bound to none.")
		}

		resp, err := h.svc.MarkUsedAtGate(c.Request().Context(), c.Param("code"), eventID, userID)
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
	// WHO is admitting (FR-268). This route carried no actor at all until then,
	// so the resolver is optional: a Handler built without one still admits and
	// simply records no scanner.
	//
	// NOT REFUSING ON A MISSING RESOLVER IS DELIBERATE, and it is a trade. The
	// alternative — 500 when nothing was wired — would turn a recording gap into
	// an outage on the Super Admin's only admission path. The cost is that a
	// wiring mistake looks exactly like a pre-migration ticket: a hyphen in the
	// Scanner column. cmd/api/main.go wires it, and a test asserts the column
	// fills for BOTH roles, because that assertion is the only thing standing
	// between here and a silent half-wiring.
	var admittedBy uuid.NullUUID
	if h.admitter != nil {
		if id, ok := h.admitter(c); ok {
			admittedBy = uuid.NullUUID{UUID: id, Valid: true}
		}
	}

	resp, err := h.svc.MarkUsed(c.Request().Context(), c.Param("code"), admittedBy)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, resp)
}
