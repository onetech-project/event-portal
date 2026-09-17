package points

import (
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// Story Management (spec 029 US4, research R16).
//
// ─────────────────────────────────────────────────────────────────────────────
// TWO SETS OF ROUTES, ONE SERVICE, AND THE DIFFERENCE IS THE SCOPE.
//
// An Admin's event comes from their credential and is applied in the statement,
// so another event's submission answers 404 rather than being refused by a
// check this file remembers to make. A Super Admin passes no event at all and
// may narrow with `event_id`. That is the only difference between the two, and
// it is why they share every handler below rather than being written twice.
// ─────────────────────────────────────────────────────────────────────────────

// RegisterStoryManagementRoutes mounts an event Admin's Story Management.
func (h *Handler) RegisterStoryManagementRoutes(g *echo.Group) {
	g.GET("/admin/story-submissions", h.listStorySubmissions(false))
	g.GET("/admin/story-submissions/:id/proofs", h.storyProofs(false))
	g.POST("/admin/story-submissions/:id/reverse", h.reverseStorySubmission(false))
}

// RegisterSuperAdminStoryRoutes mounts the Super Admin's, across every event.
//
// The paths carry NO `/super-admin` prefix: the group already does
// (`main.go`'s `adminAPI`), and repeating it here mounts
// `/api/v1/super-admin/super-admin/…` — which the permission guard catches,
// because the seeded row then names a route that does not exist.
func (h *Handler) RegisterSuperAdminStoryRoutes(g *echo.Group) {
	g.GET("/story-submissions", h.listStorySubmissions(true))
	g.GET("/story-submissions/:id/proofs", h.storyProofs(true))
	g.POST("/story-submissions/:id/reverse", h.reverseStorySubmission(true))
}

// StorySubmissionResponse is one row of the list.
//
// It NAMES the visitor — ticket name, username and email — because this is the
// staff surface whose whole job is settling who claimed what (FR-070). None of
// it reaches the public board, which carries a username and a total and nothing
// else (FR-005).
type StorySubmissionResponse struct {
	ID          uuid.UUID           `json:"id"`
	Event       *StoryEventResponse `json:"event,omitempty"`
	SubmittedAt time.Time           `json:"submitted_at"`
	VisitorName string              `json:"visitor_name"`
	Username    string              `json:"username"`
	Email       string              `json:"email"`
	// Null when the visitor claimed without pasting one (FR-045).
	StoryLink     *string         `json:"story_link"`
	PointsAwarded decimal.Decimal `json:"points_awarded"`
	Proofs        []string        `json:"proofs"`
}

// StoryEventResponse names the event a submission belongs to. Super Admin only:
// an Admin has exactly one event and does not need telling which.
type StoryEventResponse struct {
	ID   uuid.UUID `json:"id"`
	Name string    `json:"name"`
}

// StoryProofsResponse carries one short-lived link per proof.
type StoryProofsResponse struct {
	Proofs []StoryProofResponse `json:"proofs"`
}

// StoryProofResponse is one presigned read.
type StoryProofResponse struct {
	Role      string    `json:"role"`
	URL       string    `json:"url"`
	ExpiresAt time.Time `json:"expires_at"`
}

// StoryReversalResponse is what a deletion reports.
type StoryReversalResponse struct {
	SubmissionID    uuid.UUID       `json:"submission_id"`
	ReversalEntryID uuid.UUID       `json:"reversal_entry_id"`
	Delta           decimal.Decimal `json:"delta"`
}

// storyScope resolves which event the caller may act on: their own, or any.
//
// The Super Admin's `event_id` is a FILTER and an Admin's is a BOUNDARY, which
// is why they are read in different places — one from a query parameter, one
// from the credential.
func (h *Handler) storyScope(c echo.Context, superAdmin bool) (*uuid.UUID, error) {
	if superAdmin {
		return queryUUID(c, "event_id"), nil
	}
	acting, ok := h.actor(c)
	if !ok {
		return nil, apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	eventID := acting.EventID
	return &eventID, nil
}

func (h *Handler) listStorySubmissions(superAdmin bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		eventID, err := h.storyScope(c, superAdmin)
		if err != nil {
			return err
		}

		page := httpx.BindPage(c)
		rows, total, err := h.svc.ListStorySubmissions(c.Request().Context(), StorySubmissionFilter{
			EventID: eventID,
			Query:   httpx.BindSearch(c),
			Limit:   page.Limit(),
			Offset:  page.Offset(),
		})
		if err != nil {
			return err
		}

		items := make([]StorySubmissionResponse, 0, len(rows))
		for _, row := range rows {
			item := StorySubmissionResponse{
				ID: row.ID, SubmittedAt: row.SubmittedAt, VisitorName: row.VisitorName,
				Username: row.Username, Email: row.Email, StoryLink: row.StoryLink,
				PointsAwarded: row.PointsAwarded, Proofs: roleNames(row.Proofs),
			}
			if superAdmin {
				item.Event = &StoryEventResponse{ID: row.EventID, Name: row.EventName}
			}
			items = append(items, item)
		}
		// Clamped AFTER the read, against what the filter matched.
		return httpx.Respond(c, http.StatusOK, httpx.NewPage(items, page.ClampTo(total), total))
	}
}

func (h *Handler) storyProofs(superAdmin bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		eventID, err := h.storyScope(c, superAdmin)
		if err != nil {
			return err
		}
		id, err := uuid.Parse(c.Param("id"))
		if err != nil {
			// Refused identically to another event's submission: answering "that
			// is not a UUID" and "that is not yours" differently tells a caller
			// which ids are real.
			return apperr.NotFound(apperr.CodeNotFound, "That submission was not found.")
		}

		links, err := h.svc.StoryProofs(c.Request().Context(), eventID, id)
		if err != nil {
			return err
		}

		proofs := make([]StoryProofResponse, 0, len(links))
		for _, link := range links {
			proofs = append(proofs, StoryProofResponse{
				Role: string(link.Role), URL: link.URL, ExpiresAt: link.ExpiresAt,
			})
		}
		return httpx.Respond(c, http.StatusOK, StoryProofsResponse{Proofs: proofs})
	}
}

func (h *Handler) reverseStorySubmission(superAdmin bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		acting, ok := h.actor(c)
		if !ok {
			return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
		}
		eventID, err := h.storyScope(c, superAdmin)
		if err != nil {
			return err
		}
		id, err := uuid.Parse(c.Param("id"))
		if err != nil {
			return apperr.NotFound(apperr.CodeNotFound, "That submission was not found.")
		}

		result, err := h.svc.ReverseStorySubmission(c.Request().Context(), eventID, acting.UserID, id)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, StoryReversalResponse{
			SubmissionID:    result.SubmissionID,
			ReversalEntryID: result.ReversalEntryID,
			Delta:           result.Delta,
		})
	}
}

func roleNames(roles []StoryProofRole) []string {
	out := make([]string, 0, len(roles))
	for _, role := range roles {
		out = append(out, string(role))
	}
	return out
}

// --- Resetting a chosen username (spec 029 FR-041, US7) ---------------------

// RegisterUsernameResetRoute mounts the event Admin's reset. The event comes
// from the credential, so another event's visitor is unreachable.
func (h *Handler) RegisterUsernameResetRoute(g *echo.Group) {
	g.POST("/admin/leaderboard/username-reset", h.resetUsername(false))
}

// RegisterSuperAdminUsernameResetRoute mounts the Super Admin's, which names
// the event in the path because they act across all of them.
func (h *Handler) RegisterSuperAdminUsernameResetRoute(g *echo.Group) {
	g.POST("/events/:id/username-reset", h.resetUsername(true))
}

// UsernameResetRequestBody names the visitor.
//
// THE EMAIL IS IN THE BODY, never the path (research R16): a path travels
// through access logs, proxies and browser history, and a visitor's address is
// not something to scatter across them for the sake of a REST shape.
type UsernameResetRequestBody struct {
	Email string `json:"email"`
}

func (h *Handler) resetUsername(superAdmin bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		eventID, err := h.resetScope(c, superAdmin)
		if err != nil {
			return err
		}
		var req UsernameResetRequestBody
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}

		reset, err := h.svc.ResetUsername(c.Request().Context(), eventID, req.Email)
		if err != nil {
			return err
		}
		return httpx.Respond(c, http.StatusOK, UsernameResponse{
			Username:          reset.Username,
			UsernameIsDefault: reset.UsernameIsDefault,
		})
	}
}

// resetScope is which event the caller may reset a visitor at: their own, or
// the one named in the path.
func (h *Handler) resetScope(c echo.Context, superAdmin bool) (uuid.UUID, error) {
	if !superAdmin {
		acting, ok := h.actor(c)
		if !ok {
			return uuid.Nil, apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
		}
		return acting.EventID, nil
	}
	eventID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return uuid.Nil, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	return eventID, nil
}
