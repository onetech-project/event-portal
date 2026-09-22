package points

import (
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// visitorTokenHeader carries the visitor token from the application server. The
// browser never sets it: the token lives in an HttpOnly cookie that only the
// Next.js server reads and forwards (Principle X, XII).
const visitorTokenHeader = "X-Visitor-Token"

// visitorContextKey is where visitorIdentity leaves the verified identity.
const visitorContextKey = "points.visitor"

// Visitor is the identity a verified visitor token names: one email at one
// event. An assertion, not an account (Principle XII) — nothing about it proves
// the person holding the device is the person the email belongs to.
type Visitor struct {
	EventID uuid.UUID
	Email   string
}

// visitorIdentity checks the visitor token on every visitor route before the
// handler runs (spec 029 research R3).
//
// It is not authentication and must not be named as such: it checks that the
// identification endpoint accepted this email for the event in the path, which
// is all the token can say. Writes additionally re-check a live ticket inside
// their own transaction, so a ticket revoked since identification stops them.
func (h *Handler) visitorIdentity(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c echo.Context) error {
		eventID, err := uuid.Parse(c.Param("event_id"))
		if err != nil {
			return apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
		}
		raw := strings.TrimSpace(c.Request().Header.Get(visitorTokenHeader))
		if raw == "" {
			return visitorTokenRefusal()
		}
		email, err := h.svc.visitorTokens.Verify(raw, eventID)
		switch {
		case errors.Is(err, ErrVisitorSurfaceUnavailable):
			return visitorSurfaceUnavailable()
		case err != nil:
			return visitorTokenRefusal()
		}
		c.Set(visitorContextKey, Visitor{EventID: eventID, Email: email})
		return next(c)
	}
}

// visitorFrom returns the identity visitorIdentity verified. False only when a
// route was mounted without the middleware, which is a wiring bug a handler
// must refuse rather than serve.
func visitorFrom(c echo.Context) (Visitor, bool) {
	v, ok := c.Get(visitorContextKey).(Visitor)
	return v, ok
}

func visitorTokenRefusal() error {
	return apperr.New(http.StatusUnauthorized, apperr.CodeVisitorTokenInvalid,
		"Enter the email address associated with your e-ticket to continue.")
}

func visitorSurfaceUnavailable() error {
	return apperr.New(http.StatusServiceUnavailable, apperr.CodeVisitorSurfaceUnavailable,
		"The challenge is unavailable right now. Please try again later.")
}

// --- Identification and the recognised standing (spec 029 US2) ------------

// RegisterVisitorIdentifyRoute mounts "COME JOIN US!" on a group the composition
// root has put behind RATE_LIMIT_VISITOR_IDENTIFY (research R17): it answers
// whether an email holds a ticket, which is worth enumerating.
func (h *Handler) RegisterVisitorIdentifyRoute(g *echo.Group) {
	g.POST("/leaderboard/:event_id/visitor/identify", h.identifyVisitor)
}

// RegisterVisitorStandingRoute mounts the recognised visitor's own standing,
// behind the visitor token. A read of one person's own figures: not throttled.
func (h *Handler) RegisterVisitorStandingRoute(g *echo.Group) {
	g.GET("/leaderboard/:event_id/me", h.visitorStanding, h.visitorIdentity)
}

// IdentifyRequestBody is what the dialog sends.
type IdentifyRequestBody struct {
	Email string `json:"email"`
}

// IdentifyResponse is an accepted identification.
type IdentifyResponse struct {
	Token     string            `json:"token"`
	ExpiresAt time.Time         `json:"expires_at"`
	Visitor   IdentifiedVisitor `json:"visitor"`
}

// IdentifiedVisitor is who the chip will name.
type IdentifiedVisitor struct {
	EntryID           string `json:"entry_id"`
	Username          string `json:"username"`
	UsernameIsDefault bool   `json:"username_is_default"`
}

// VisitorStandingResponse is `GET /leaderboard/:event_id/me`.
//
// `rank` is a POINTER with omitempty, so outside the Top 20 the key is ABSENT
// rather than null (FR-026): a null still says "there is a rank field, and it
// is being withheld".
type VisitorStandingResponse struct {
	EntryID           string                `json:"entry_id"`
	Username          string                `json:"username"`
	UsernameIsDefault bool                  `json:"username_is_default"`
	Points            decimal.Decimal       `json:"points"`
	Rank              *int                  `json:"rank,omitempty"`
	Gap               StandingGapResponse   `json:"gap"`
	EndsAt            time.Time             `json:"ends_at"`
	Mission           MissionStatusResponse `json:"mission"`
}

// StandingGapResponse carries no points for "defend".
type StandingGapResponse struct {
	Kind   string           `json:"kind"`
	Points *decimal.Decimal `json:"points,omitempty"`
}

// MissionStatusResponse is the mission as the standing reports it.
type MissionStatusResponse struct {
	State           string                  `json:"state"`
	PointsPerUpload decimal.Decimal         `json:"points_per_upload"`
	UsedToday       int32                   `json:"used_today"`
	DailyLimit      int32                   `json:"daily_limit"`
	Accounts        MissionAccountsResponse `json:"accounts"`
}

// MissionAccountsResponse names who the mission asks a visitor to follow and tag
// (spec 029 FR-080). Handles travel WITHOUT their '@' — the sigil is punctuation
// the page adds, and sending it would make one account two strings.
//
// `follow_event` is EMPTY when the event has marked no account, which the page
// renders as "our Instagram" rather than as a missing value. Nothing here is
// personal data: both name a public account anybody may visit.
type MissionAccountsResponse struct {
	FollowEvent    string `json:"follow_event"`
	FollowPlatform string `json:"follow_platform"`
	PlatformName   string `json:"platform_name"`
}

func (h *Handler) identifyVisitor(c echo.Context) error {
	eventID, err := publicBoardEventID(c)
	if err != nil {
		return err
	}
	var req IdentifyRequestBody
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	identified, err := h.svc.Identify(c.Request().Context(), eventID, req.Email)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, IdentifyResponse{
		Token:     identified.Token,
		ExpiresAt: identified.ExpiresAt,
		Visitor: IdentifiedVisitor{
			EntryID:           identified.EntryID,
			Username:          identified.Username,
			UsernameIsDefault: identified.UsernameIsDefault,
		},
	})
}

func (h *Handler) visitorStanding(c echo.Context) error {
	visitor, ok := visitorFrom(c)
	if !ok {
		return visitorTokenRefusal()
	}
	standing, err := h.svc.Standing(c.Request().Context(), visitor.EventID, visitor.Email)
	if err != nil {
		return err
	}

	gap := StandingGapResponse{Kind: standing.Gap.Kind}
	if standing.Gap.Kind != GapDefend {
		points := standing.Gap.Points
		gap.Points = &points
	}
	return httpx.Respond(c, http.StatusOK, VisitorStandingResponse{
		EntryID:           standing.EntryID,
		Username:          standing.Username,
		UsernameIsDefault: standing.UsernameIsDefault,
		Points:            standing.Points,
		Rank:              standing.Rank,
		Gap:               gap,
		EndsAt:            standing.EndsAt,
		Mission: MissionStatusResponse{
			State:           standing.Mission.State,
			PointsPerUpload: standing.Mission.PointsPerUpload,
			UsedToday:       standing.Mission.UsedToday,
			DailyLimit:      standing.Mission.DailyLimit,
			Accounts: MissionAccountsResponse{
				FollowEvent:    standing.Mission.Accounts.FollowEvent,
				FollowPlatform: standing.Mission.Accounts.FollowPlatform,
				PlatformName:   standing.Mission.Accounts.PlatformName,
			},
		},
	})
}

// --- Change Username (spec 029 US5) ----------------------------------------

// RegisterVisitorUsernameRoute mounts Change Username on a group the
// composition root has put behind RATE_LIMIT_VISITOR_USERNAME (research R17):
// it is a write, and a name is visible to every other visitor on the board.
func (h *Handler) RegisterVisitorUsernameRoute(g *echo.Group) {
	g.PUT("/leaderboard/:event_id/visitor/username", h.setVisitorUsername, h.visitorIdentity)
}

// UsernameRequestBody is what the Change Username dialog sends.
type UsernameRequestBody struct {
	Username string `json:"username"`
}

// UsernameResponse is the saved name. `username_is_default` is false by
// construction — a chosen name is never a default one (FR-035).
type UsernameResponse struct {
	Username          string `json:"username"`
	UsernameIsDefault bool   `json:"username_is_default"`
}

func (h *Handler) setVisitorUsername(c echo.Context) error {
	visitor, ok := visitorFrom(c)
	if !ok {
		return visitorTokenRefusal()
	}
	var req UsernameRequestBody
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	chosen, err := h.svc.SetUsername(c.Request().Context(), visitor.EventID, visitor.Email, req.Username)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, UsernameResponse{
		Username:          chosen.Username,
		UsernameIsDefault: chosen.UsernameIsDefault,
	})
}

// --- The Instagram Story mission (spec 029 US3) ----------------------------

// RegisterVisitorStoryRoutes mounts the mission's two writes on a group the
// composition root has put behind RATE_LIMIT_VISITOR_SUBMIT (research R17), and
// behind the visitor token: both act on one identified visitor's behalf.
func (h *Handler) RegisterVisitorStoryRoutes(g *echo.Group) {
	g.POST("/leaderboard/:event_id/story/upload-credentials", h.mintStoryUploads, h.visitorIdentity)
	g.POST("/leaderboard/:event_id/story", h.submitStory, h.visitorIdentity)
}

// StoryCredentialsRequestBody names the three proofs about to be uploaded.
type StoryCredentialsRequestBody struct {
	Files []StoryFileRequest `json:"files"`
}

// StoryFileRequest is one proof's role and the type its bytes will be.
type StoryFileRequest struct {
	Role        string `json:"role"`
	ContentType string `json:"content_type"`
}

// StoryCredentialsResponse carries one single-object credential per role.
type StoryCredentialsResponse struct {
	Credentials []StoryCredentialResponse `json:"credentials"`
}

// StoryCredentialResponse is spec 028's credential shape plus the role it is
// for. ORDER MATTERS in the browser: every field, then the file LAST.
type StoryCredentialResponse struct {
	Role      string            `json:"role"`
	UploadID  uuid.UUID         `json:"upload_id"`
	URL       string            `json:"url"`
	Fields    map[string]string `json:"fields"`
	ExpiresAt time.Time         `json:"expires_at"`
	MaxBytes  int               `json:"max_bytes"`
}

// SubmitStoryRequestBody is the claim itself.
type SubmitStoryRequestBody struct {
	// StoryLink is required (FR-045, tightened 2026-09-22).
	StoryLink string              `json:"story_link"`
	Proofs    []StoryProofRequest `json:"proofs"`
}

// StoryProofRequest names one uploaded proof by the id the credential returned.
type StoryProofRequest struct {
	Role      string `json:"role"`
	UploadID  string `json:"upload_id"`
	SizeBytes *int64 `json:"size_bytes"`
}

// SubmitStoryResponse is a credited claim.
type SubmitStoryResponse struct {
	SubmissionID  uuid.UUID       `json:"submission_id"`
	PointsAwarded decimal.Decimal `json:"points_awarded"`
	Points        decimal.Decimal `json:"points"`
}

func (h *Handler) mintStoryUploads(c echo.Context) error {
	visitor, ok := visitorFrom(c)
	if !ok {
		return visitorTokenRefusal()
	}
	var req StoryCredentialsRequestBody
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	// ONE content type for the whole set: the browser compresses to JPEG before
	// asking (FR-076), so three different types would describe something the
	// mission cannot produce.
	contentType := ""
	roles := make([]StoryProofRole, 0, len(req.Files))
	for _, file := range req.Files {
		roles = append(roles, StoryProofRole(file.Role))
		if contentType == "" {
			contentType = file.ContentType
		} else if contentType != file.ContentType {
			return apperr.BadRequest(apperr.CodeValidation,
				"Every proof must be uploaded in the same format.")
		}
	}

	credentials, err := h.svc.MintStoryUploads(c.Request().Context(), visitor.EventID, visitor.Email, roles, contentType)
	if err != nil {
		return err
	}

	out := make([]StoryCredentialResponse, 0, len(credentials))
	for _, credential := range credentials {
		out = append(out, StoryCredentialResponse{
			Role:      string(credential.Role),
			UploadID:  credential.UploadID,
			URL:       credential.URL,
			Fields:    credential.Fields,
			ExpiresAt: credential.ExpiresAt,
			MaxBytes:  objectstore.MaxProofBytes,
		})
	}
	return httpx.Respond(c, http.StatusOK, StoryCredentialsResponse{Credentials: out})
}

func (h *Handler) submitStory(c echo.Context) error {
	visitor, ok := visitorFrom(c)
	if !ok {
		return visitorTokenRefusal()
	}
	var req SubmitStoryRequestBody
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	proofs := make([]StoryProof, 0, len(req.Proofs))
	for _, proof := range req.Proofs {
		uploadID, err := uuid.Parse(proof.UploadID)
		if err != nil {
			// An unparseable id is the same answer as one that claims nothing:
			// the proof is not there.
			return errStoryProofMissing()
		}
		proofs = append(proofs, StoryProof{
			Role: StoryProofRole(proof.Role), UploadID: uploadID, SizeBytes: proof.SizeBytes,
		})
	}

	result, err := h.svc.SubmitStory(c.Request().Context(), visitor.EventID, visitor.Email, SubmitStoryRequest{
		Link: req.StoryLink, Proofs: proofs,
	})
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusCreated, SubmitStoryResponse{
		SubmissionID:  result.SubmissionID,
		PointsAwarded: result.PointsAwarded,
		Points:        result.Points,
	})
}

// --- The public board (spec 029 US1) ---------------------------------------

// RegisterPublicBoardRoutes mounts the public leaderboard and its live stream.
//
// On the PUBLIC group: reading the board needs no identity (FR-001). The read is
// served through the admitted ranking cache; the stream caps concurrent
// connections per address itself, the checkout status stream's shape.
func (h *Handler) RegisterPublicBoardRoutes(g *echo.Group) {
	g.GET("/leaderboard/:event_id", h.publicBoard)
	g.GET("/leaderboard/:event_id/stream", h.publicBoardStream)
}

// WithBoardStreamCap sets the per-address ceiling on open public board streams,
// or removes it. The composition root owns the number (Principle IX).
func (h *Handler) WithBoardStreamCap(enabled bool, maxConns int) *Handler {
	h.boardStreams = &boardStreamLimiter{disabled: !enabled, limit: maxConns, open: map[string]int{}}
	return h
}

// PublicBoardResponse is the public board on the wire. Every key is one the
// public may see; the handler test pins the set (SC-002).
type PublicBoardResponse struct {
	Event   PublicBoardEvent   `json:"event"`
	EndsAt  time.Time          `json:"ends_at"`
	Mission PublicBoardMission `json:"mission"`
	Entries []PublicEntry      `json:"entries"`
}

// PublicBoardEvent names the event the board belongs to.
type PublicBoardEvent struct {
	ID      uuid.UUID `json:"id"`
	Name    string    `json:"name"`
	Slug    string    `json:"slug"`
	LogoURL string    `json:"logo_url"`
}

// PublicBoardMission is what the board says about the story mission.
type PublicBoardMission struct {
	PointsPerUpload decimal.Decimal `json:"points_per_upload"`
	Enabled         bool            `json:"enabled"`
}

func publicBoardEventID(c echo.Context) (uuid.UUID, error) {
	eventID, err := uuid.Parse(c.Param("event_id"))
	if err != nil {
		return uuid.Nil, apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	return eventID, nil
}

func (h *Handler) publicBoard(c echo.Context) error {
	eventID, err := publicBoardEventID(c)
	if err != nil {
		return err
	}
	board, err := h.svc.PublicBoard(c.Request().Context(), eventID)
	if errors.Is(err, ErrNotFound) {
		return apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
	}
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, PublicBoardResponse{
		Event: PublicBoardEvent{
			ID: board.Event.ID, Name: board.Event.Name, Slug: board.Event.Slug, LogoURL: board.Event.LogoURL,
		},
		EndsAt:  board.EndsAt,
		Mission: PublicBoardMission{PointsPerUpload: board.PointsPerUpload, Enabled: board.MissionEnabled},
		Entries: board.Entries,
	})
}

// publicBoardStream is the live public board (research R9).
//
// The visitor token is OPTIONAL here and never a reason to refuse: an anonymous
// viewer gets the board, an identified one additionally learns when their own
// entry changed. A token that does not verify is treated as no token.
func (h *Handler) publicBoardStream(c echo.Context) error {
	eventID, err := publicBoardEventID(c)
	if err != nil {
		return err
	}

	release, ok := h.boardStreams.acquire(c.RealIP())
	if !ok {
		return apperr.New(http.StatusTooManyRequests, apperr.CodeRateLimited,
			"Too many open leaderboard streams from this address.")
	}
	defer release()

	req := c.Request()
	// Resolved BEFORE switching to SSE framing, so an unknown event is an
	// ordinary enveloped 404 rather than a stream that never says anything.
	if h.svc.events == nil {
		return errors.New("points: no event provider attached")
	}
	if _, err := h.svc.events.PublishedEvent(req.Context(), eventID); err != nil {
		if errors.Is(err, ErrNotFound) {
			return apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
		}
		return err
	}

	email := ""
	if raw := strings.TrimSpace(req.Header.Get(visitorTokenHeader)); raw != "" {
		if verified, err := h.svc.visitorTokens.Verify(raw, eventID); err == nil {
			email = verified
		}
	}

	frames, unsubscribe := h.svc.SubscribePublicBoard(eventID, email)
	defer unsubscribe()

	res := c.Response()
	res.Header().Set(echo.HeaderContentType, "text/event-stream")
	res.Header().Set(echo.HeaderCacheControl, "no-cache, no-transform")
	res.Header().Set(echo.HeaderConnection, "keep-alive")
	res.Header().Set("X-Accel-Buffering", "no")
	res.WriteHeader(http.StatusOK)

	// The first frame goes out immediately, so a viewer on a quiet event can
	// tell a working stream from a broken one.
	first, err := h.svc.PublicBoardFrame(req.Context(), eventID)
	if err != nil {
		return nil
	}
	if err := writeBoardFrame(res, first); err != nil {
		return nil
	}

	heartbeat := time.NewTicker(25 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-req.Context().Done():
			return nil
		case <-heartbeat.C:
			if _, err := res.Write([]byte(": keep-alive\n\n")); err != nil {
				return nil
			}
			res.Flush()
		case frame := <-frames:
			if err := writeBoardFrame(res, frame); err != nil {
				return nil
			}
		}
	}
}

func writeBoardFrame(res *echo.Response, frame []byte) error {
	if _, err := res.Write(append(append([]byte("data: "), frame...), '\n', '\n')); err != nil {
		return err
	}
	res.Flush()
	return nil
}

// boardStreamLimiter caps concurrent public board streams per client address.
//
// The payment domain has the same small counter for its status stream; domains
// may not import one another (Principle I), so each keeps its own rather than
// reaching across.
type boardStreamLimiter struct {
	mu       sync.Mutex
	disabled bool
	limit    int
	open     map[string]int
}

func (l *boardStreamLimiter) acquire(ip string) (release func(), ok bool) {
	if l == nil || l.disabled {
		return func() {}, true
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.open[ip] >= l.limit {
		return nil, false
	}
	l.open[ip]++
	var once sync.Once
	return func() {
		once.Do(func() {
			l.mu.Lock()
			l.open[ip]--
			if l.open[ip] <= 0 {
				delete(l.open, ip)
			}
			l.mu.Unlock()
		})
	}, true
}
