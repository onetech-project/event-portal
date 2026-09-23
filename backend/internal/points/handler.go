package points

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// Acting is who the request is, as this domain needs it.
//
// Declared here and satisfied in cmd/api, because the actor lives in the `auth`
// domain and Principle II does not let this one import it. Only the three ids
// are taken: this domain has no business with a display name or a role.
type Acting struct {
	EventID  uuid.UUID
	TenantID uuid.UUID
	BoothID  uuid.UUID
	UserID   uuid.UUID
}

// ActorResolver reads the acting context off a request. It returns false when
// the request did not pass through authentication, which the handlers treat as
// a refusal rather than as an anonymous caller.
type ActorResolver func(c echo.Context) (Acting, bool)

// Handler exposes the tenant and booth surfaces.
type Handler struct {
	svc    *Service
	proofs objectstore.Proofs
	actor  ActorResolver
	// The shared secret the object store presents on its notification endpoint
	// (FR-157). Empty refuses every notification — see authenticEvent for why
	// that is the only safe default.
	eventToken string
	log        *logger.Logger
	// boardStreams caps open public board streams per address (spec 029).
	// Nil until WithBoardStreamCap, which means uncapped.
	boardStreams *boardStreamLimiter
	// sessionCheck re-asks whether the staff member holding an open stream is
	// still entitled to it (spec 030). Nil means never re-asked, which is what
	// every caller but cmd/api wants.
	sessionCheck SessionCheck
	// streamHeartbeat is how often a held-open stream writes its keep-alive, and
	// therefore how often sessionCheck runs.
	streamHeartbeat time.Duration
}

// SessionCheck reports whether the request's session is still live and still
// entitled to act. A non-nil error ends the stream.
//
// A function rather than a dependency, because `points` may not import `auth`
// (Principle II). cmd/api supplies the closure that resolves the session.
type SessionCheck func(c echo.Context) error

// defaultStreamHeartbeat is the keep-alive interval for a held-open stream. SSE
// has no application-level ping, and an idle connection is dropped by proxies
// and by some mobile networks after a minute or two.
const defaultStreamHeartbeat = 25 * time.Second

// NewHandler builds the points HTTP handler.
func NewHandler(svc *Service, proofs objectstore.Proofs, actor ActorResolver) *Handler {
	return &Handler{
		svc: svc, proofs: proofs, actor: actor, log: svc.log,
		streamHeartbeat: defaultStreamHeartbeat,
	}
}

// WithSessionCheck makes a held-open staff stream re-ask whether its sign-in is
// still good (spec 030).
//
// Without it a stream is authorised ONCE, at connect, and then runs until the
// browser goes away — so a sign-out, a deactivation or a replayed refresh token
// would leave live data flowing to someone whose access has ended. That gap
// mattered less when a session lasted as long as its token; renewal makes these
// connections outlive several credentials.
func (h *Handler) WithSessionCheck(check SessionCheck) *Handler {
	h.sessionCheck = check
	return h
}

// WithStreamHeartbeat overrides the keep-alive interval. For TESTS: a scenario
// proving a stream closes when its session ends should not wait 25 seconds to
// see it.
func (h *Handler) WithStreamHeartbeat(d time.Duration) *Handler {
	if d > 0 {
		h.streamHeartbeat = d
	}
	return h
}

// WithObjectEvents supplies the secret the store must present.
//
// A separate call rather than a constructor parameter, matching WithProofs on
// the service: the notification endpoint is optional infrastructure, and a
// deployment without a store has no use for it.
func (h *Handler) WithObjectEvents(token string) *Handler {
	h.eventToken = token
	return h
}

// RegisterTenantRoutes mounts the till's three endpoints. The caller supplies a
// group already carrying authentication and authorization.
func (h *Handler) RegisterTenantRoutes(g *echo.Group) {
	g.GET("/tenant/scan/:ticket_code", h.scan)
	g.POST("/tenant/upload-credential", h.uploadCredential)
	g.POST("/tenant/transaction", h.transaction)
}

// ScanResponse is what a till shows after a scan.
//
// It carries the holder's email because the till displays it behind an expand
// toggle, and a placeholder when the ticket has none. It does NOT carry a
// balance: the till's job is to add points, and showing a running total invites
// a cashier to arbitrate a dispute at the counter.
type ScanResponse struct {
	TicketID    uuid.UUID `json:"ticket_id"`
	TicketCode  string    `json:"ticket_code"`
	VisitorName string    `json:"visitor_name"`
	Email       string    `json:"email"`
	// EmailIsPlaceholder tells the screen to present the address as absent
	// rather than as something a visitor would recognise.
	EmailIsPlaceholder bool `json:"email_is_placeholder"`

	// `MinTransactionAmount` WAS HERE, and is gone with the rule (FR-068 and
	// FR-079, withdrawn). The till used it to disable its own submit below the
	// event's floor; there is no floor, so there is nothing to disable for.
	//
	// REMOVED rather than left returning zero: a till reading a zero minimum
	// behaves correctly by accident, and accidental correctness stops holding
	// the moment someone repurposes the field.
	//
	// It was also the ONLY reason this handler read the settings row, so its
	// removal takes a database round trip off the hottest operator path.
	//
	// Do NOT put the tenant rule here so the till can preview an award. FR-077
	// and FR-083 say what the cashier sees, and a projected point total is in
	// neither — pricing is FR-085's business, at submission.
}

func (h *Handler) scan(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	holder, err := h.svc.ResolveTicket(c.Request().Context(), acting.EventID, c.Param("ticket_code"))
	if err != nil {
		return err
	}

	return httpx.Respond(c, http.StatusOK, ScanResponse{
		TicketID:           holder.TicketID,
		TicketCode:         holder.TicketCode,
		VisitorName:        holder.Name,
		Email:              holder.Email,
		EmailIsPlaceholder: IsPlaceholderEmail(holder.Email),
	})
}

// UploadCredentialRequest names the one file about to be sent.
type UploadCredentialRequest struct {
	ContentType string `json:"content_type"`
}

// UploadCredentialResponse is everything the browser needs to upload directly.
//
// ORDER MATTERS on the browser side: append every field, then the file LAST.
// S3 ignores any field appearing after `file`, so a form built the other way
// round uploads an object with none of the constraints attached.
type UploadCredentialResponse struct {
	UploadID  uuid.UUID         `json:"upload_id"`
	URL       string            `json:"url"`
	Fields    map[string]string `json:"fields"`
	ExpiresAt time.Time         `json:"expires_at"`
	MaxBytes  int               `json:"max_bytes"`
}

func (h *Handler) uploadCredential(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	var req UploadCredentialRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	cred, err := h.proofs.MintUpload(c.Request().Context(), objectstore.UploadSpec{
		Type:        objectstore.TypeTenantProof,
		EventID:     acting.EventID,
		TenantID:    acting.TenantID,
		ContentType: req.ContentType,
	})
	if err != nil {
		return uploadError(err)
	}

	// The intent row is written AFTER the credential is minted and before the
	// browser uploads. Its `ref_id` stays NULL until a sale claims it, and that
	// NULL is the whole orphan test — an upload nobody consumed is invisible to
	// every surface and is swept.
	//
	// The event and tenant are NOT passed: they were used to build the key above
	// and live there. Storing them again would be a second copy the key could
	// contradict.
	uploadID, err := h.svc.repo.CreateUpload(c.Request().Context(),
		cred.Key, objectstore.TypeTenantProof, acting.UserID, req.ContentType)
	if err != nil {
		return err
	}

	return httpx.Respond(c, http.StatusOK, UploadCredentialResponse{
		UploadID:  uploadID,
		URL:       cred.URL,
		Fields:    cred.Fields,
		ExpiresAt: cred.ExpiresAt,
		MaxBytes:  objectstore.MaxProofBytes,
	})
}

// TransactionRequest is a completed sale.
type TransactionRequest struct {
	TicketCode string `json:"ticket_code"`
	// Amount arrives as a decimal STRING so no precision is lost in JSON, the
	// same shape money takes everywhere else on this wire.
	Amount       string      `json:"amount"`
	ProofUploads []uuid.UUID `json:"proof_uploads"`
	ProofSize    *int64      `json:"proof_size_bytes"`
}

// TransactionResponse deliberately echoes no amount back. There is nowhere for
// it to have come from: the figure was discarded before this struct existed.
type TransactionResponse struct {
	TransactionID uuid.UUID       `json:"transaction_id"`
	VisitorName   string          `json:"visitor_name"`
	PointsAwarded decimal.Decimal `json:"points_awarded"`
	BalanceAfter  decimal.Decimal `json:"balance_after"`
}

func (h *Handler) transaction(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	var req TransactionRequest
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}

	amount, err := decimal.NewFromString(req.Amount)
	if err != nil {
		return apperr.BadRequest(apperr.CodeValidation, "Enter a valid amount.")
	}
	if amount.IsNegative() {
		return apperr.BadRequest(apperr.CodeValidation, "Enter a valid amount.")
	}

	result, err := h.svc.RecordSale(c.Request().Context(), SaleRequest{
		EventID:      acting.EventID,
		TenantID:     acting.TenantID,
		Cashier:      acting.UserID,
		TicketCode:   req.TicketCode,
		Amount:       amount,
		ProofUploads: req.ProofUploads,
		ProofSize:    req.ProofSize,
	})
	if err != nil {
		return err
	}

	return httpx.Respond(c, http.StatusOK, TransactionResponse{
		TransactionID: result.TransactionID,
		VisitorName:   result.Visitor.Name,
		PointsAwarded: result.PointsAwarded,
		BalanceAfter:  result.BalanceAfter,
	})
}

// uploadError turns an object-store refusal into something a cashier can act
// on, and names the STEP that failed rather than reporting a generic error —
// a sale that cannot attach evidence has to say so, or the operator retries the
// wrong thing (FR-069).
func uploadError(err error) error {
	switch {
	case errors.Is(err, objectstore.ErrUnsupportedContentType):
		return apperr.BadRequest(apperr.CodeValidation,
			"Attach a JPG or PNG image.")
	case errors.Is(err, objectstore.ErrDisabled):
		return apperr.New(http.StatusServiceUnavailable, apperr.CodeObjectStoreUnavailable,
			"Documents cannot be attached right now, so the sale cannot be recorded. Please try again shortly.")
	default:
		return err
	}
}

// RegisterBoothRoutes mounts the booth operator's two endpoints.
//
// MOUNT ON A NAMED GROUP. `cmd/api/permissions_test.go` derives which routes are
// permissioned from the variable NAMES of the groups in main.go, so routes hung
// on an inline `e.Group(...)` are invisible to it — it reports green while they
// go unchecked. That happened once already with the tenant routes.
func (h *Handler) RegisterBoothRoutes(g *echo.Group) {
	g.GET("/game-master/scan/:ticket_code", h.boothScan)
	g.POST("/game-master/award", h.award)
}

// BoothScanResponse is the tenant scan plus what this booth may still grant.
type BoothScanResponse struct {
	Status string        `json:"status"`
	Ticket ScannedTicket `json:"ticket"`
	Booth  ScannedBooth  `json:"booth"`
	Limit  ScannedLimit  `json:"limit"`
	Games  int64         `json:"games_played"`
}

// ScannedTicket identifies the visitor being awarded.
type ScannedTicket struct {
	ID   uuid.UUID `json:"id"`
	Code string    `json:"code"`
	Name string    `json:"visitor_name"`
	// Email is the same placeholder-aware pair the till gets: a ticket with no
	// registered address still has a balance key, and a screen must be able to
	// tell that key apart from something a visitor would recognise.
	Email              string `json:"visitor_email"`
	EmailIsPlaceholder bool   `json:"email_is_placeholder"`
}

// ScannedBooth is which booth is asking and what it awards.
type ScannedBooth struct {
	Name  string          `json:"name"`
	Award decimal.Decimal `json:"award"`
}

// ScannedLimit is the allowance, reported and never enforced from.
type ScannedLimit struct {
	// MaxPerTicket nil means UNLIMITED, and is serialised as JSON null rather
	// than as a large number or a zero — both of which a client would have to
	// special-case, and one of which reads as "none allowed".
	MaxPerTicket   *int32 `json:"max_per_ticket"`
	AlreadyAwarded int32  `json:"already_awarded"`
}

func (h *Handler) boothScan(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	view, err := h.svc.ResolveForAward(c.Request().Context(),
		acting.EventID, acting.BoothID, c.Param("ticket_code"))
	if err != nil {
		return err
	}

	// "valid" unconditionally, INCLUDING at the limit (FR-100). The ticket's
	// validity and the booth's remaining allowance are two separate facts, and
	// collapsing them would have an operator turn a legitimate visitor away.
	return httpx.Respond(c, http.StatusOK, BoothScanResponse{
		Status: "valid",
		Ticket: ScannedTicket{
			ID:                 view.Visitor.TicketID,
			Code:               view.Visitor.TicketCode,
			Name:               view.Visitor.Name,
			Email:              view.Visitor.Email,
			EmailIsPlaceholder: IsPlaceholderEmail(view.Visitor.Email),
		},
		Booth: ScannedBooth{Name: view.Booth.Name, Award: view.Booth.Points},
		Limit: ScannedLimit{
			MaxPerTicket:   view.Booth.Limit,
			AlreadyAwarded: view.AlreadyAwarded,
		},
		Games: view.GamesPlayed,
	})
}

// AwardRequestBody is the whole request. There is nothing else in it, and that
// is the requirement rather than a simplification: no amount, no override, no
// file (FR-097). An operator cannot decide what a visitor is worth.
type AwardRequestBody struct {
	TicketID uuid.UUID `json:"ticket_id"`
}

// AwardResponse reports the award and the allowance that remains.
type AwardResponse struct {
	EntryID        uuid.UUID       `json:"entry_id"`
	VisitorName    string          `json:"visitor_name"`
	PointsAwarded  decimal.Decimal `json:"points_awarded"`
	BalanceAfter   decimal.Decimal `json:"balance_after"`
	AlreadyAwarded int32           `json:"already_awarded"`
	GamesPlayed    int64           `json:"games_played"`
}

func (h *Handler) award(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	var req AwardRequestBody
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}
	if req.TicketID == uuid.Nil {
		return apperr.BadRequest(apperr.CodeValidation, "Scan a ticket first.")
	}

	result, err := h.svc.AwardPoints(c.Request().Context(), AwardRequest{
		EventID:  acting.EventID,
		BoothID:  acting.BoothID,
		Operator: acting.UserID,
		TicketID: req.TicketID,
	})
	if err != nil {
		return err
	}

	return httpx.Respond(c, http.StatusOK, AwardResponse{
		EntryID:        result.Entry.ID,
		VisitorName:    result.Visitor.Name,
		PointsAwarded:  result.PointsAwarded,
		BalanceAfter:   result.BalanceAfter,
		AlreadyAwarded: result.AlreadyAwarded,
		GamesPlayed:    result.GamesPlayed,
	})
}

// RegisterAdminRoutes mounts the event's point configuration (FR-065 to FR-074).
//
// Mount on a NAMED group — see RegisterBoothRoutes for why.
func (h *Handler) RegisterAdminRoutes(g *echo.Group) {
	g.GET("/admin/point-settings", h.getSettings)
	g.PUT("/admin/point-settings", h.saveSettings)
}

// SettingsResponse is the configuration in force.
//
// Decimals are STRINGS on this wire, as money and points are everywhere else:
// a JSON number is an IEEE double, and a step amount that rounds changes what
// every future sale is worth.
type SettingsResponse struct {
	// TenantRule carries BOTH modes and the selector, exactly as stored. A
	// client rendering the inactive editor reads it from here rather than
	// remembering what it sent.
	TenantRule        TenantRule      `json:"tenant_rule"`
	DefaultBoothAward decimal.Decimal `json:"default_booth_award"`
	// DefaultAwardLimit null means UNLIMITED — a real setting, not a missing one.
	DefaultAwardLimit *int32 `json:"default_award_limit"`
	// DefaultAwardPeriod is the global every booth follows until it overrides.
	DefaultAwardPeriod string `json:"default_award_period"`
	// The self-service submission source (FR-216). The limit is a DAILY
	// allowance; there is no period field because the period is fixed, and a
	// client must not infer one is coming.
	SocialPointsPerUpload decimal.Decimal `json:"social_points_per_upload"`
	SocialUploadLimit     int32           `json:"social_upload_limit"`
}

func (h *Handler) getSettings(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	settings, err := h.svc.repo.Settings(c.Request().Context(), acting.EventID)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, settingsResponse(settings))
}

// SettingsRequest is a complete configuration.
//
// Amounts arrive as decimal strings. `default_award_limit` is a nullable number
// where null means unlimited, which is why it is a pointer rather than a zero
// standing in for "none".
type SettingsRequest struct {
	// TenantRule REPLACES the stored document whole; it is never merged into it.
	//
	// A request naming a mode without the branch it selects is REFUSED, not
	// completed from what is stored. Merging would make "what did I just save?"
	// unanswerable from the request alone — and a client keeping the other
	// branch loses nothing by sending it back, since it read the whole document
	// to render the screen.
	TenantRule         *TenantRuleRequest `json:"tenant_rule"`
	DefaultBoothAward  string             `json:"default_booth_award"`
	DefaultAwardLimit  *int32             `json:"default_award_limit"`
	DefaultAwardPeriod string             `json:"default_award_period"`

	SocialPointsPerUpload string `json:"social_points_per_upload"`
	SocialUploadLimit     int32  `json:"social_upload_limit"`
}

// TenantRuleRequest is the rule as it arrives: decimals are STRINGS, like every
// other money and point value on this wire.
//
// `Multiply` is a pointer so that its ABSENCE is distinguishable from a
// zero-valued object — absent is refused, zero is a number an admin may have
// meant. `Conditions` is a slice whose nil and empty forms mean the same thing:
// no rules, which prices every sale at zero and is a valid configuration.
type TenantRuleRequest struct {
	Mode       string                       `json:"mode"`
	Multiply   *TenantRuleMultiplyRequest   `json:"multiply"`
	Conditions []TenantRuleConditionRequest `json:"conditions"`
}

type TenantRuleMultiplyRequest struct {
	Amount string `json:"amount"`
	Point  string `json:"point"`
}

type TenantRuleConditionRequest struct {
	Operator string `json:"operator"`
	Amount   string `json:"amount"`
	Point    string `json:"point"`
}

func (h *Handler) saveSettings(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	var req SettingsRequest
	// A value of the wrong kind — 2.5 in a whole-number limit — is refused under
	// its own field rather than as an unparseable body (spec 026 FR-019b).
	if err := httpx.BindBody(c, &req, "The request body could not be parsed."); err != nil {
		return err
	}

	write := SettingsWrite{
		DefaultAwardLimit:  req.DefaultAwardLimit,
		DefaultAwardPeriod: req.DefaultAwardPeriod,
		SocialUploadLimit:  req.SocialUploadLimit,
	}
	for _, field := range []struct {
		name  string
		raw   string
		into  *decimal.Decimal
		label string
	}{
		{"default_booth_award", req.DefaultBoothAward, &write.DefaultBoothAward, "booth award"},
		{"social_points_per_upload", req.SocialPointsPerUpload, &write.SocialPointsPerUpload, "points per upload"},
	} {
		value, err := decimal.NewFromString(field.raw)
		if err != nil {
			// Named, like every other refusal in FR-073: an unreadable figure is
			// as actionable as an out-of-range one, and only if the screen is
			// told which box it came from.
			sentence := fmt.Sprintf("Enter a valid %s.", field.label)
			return apperr.BadRequest(apperr.CodeValidation, sentence).
				WithData(map[string]string{field.name: sentence})
		}
		*field.into = value
	}

	rule, err := req.TenantRule.decode()
	if err != nil {
		return err
	}
	write.TenantRule = rule

	settings, err := h.svc.SaveSettings(c.Request().Context(), acting.EventID, acting.UserID, write)
	if err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, settingsResponse(settings))
}

// decode turns the wire rule into the domain one, refusing an INCOMPLETE
// document rather than completing it from what is stored (FR-211).
//
// A nil receiver — the key absent altogether — is that same refusal. The whole
// document is the unit of save, so "no rule" is not a partial update; it is a
// request that cannot be honoured.
func (r *TenantRuleRequest) decode() (TenantRule, error) {
	if r == nil {
		// No field map: no input owns the whole document, and a field error
		// under a name nothing renders is how a refusal goes unseen (spec 026
		// FR-016a).
		return TenantRule{}, apperr.BadRequest(apperr.CodeValidation,
			"Send the whole tenant rule, including the mode it is not using.")
	}
	if r.Multiply == nil {
		return TenantRule{}, apperr.BadRequest(apperr.CodeValidation,
			"Send the multiply rule as well, so switching back to it keeps its values.")
	}

	rule := TenantRule{
		Mode:       TenantRuleMode(strings.TrimSpace(r.Mode)),
		Conditions: make([]TenantRuleCondition, 0, len(r.Conditions)),
	}

	amount, err := ruleDecimal(r.Multiply.Amount, "tenant_rule.multiply.amount", "multiply amount")
	if err != nil {
		return TenantRule{}, err
	}
	point, err := ruleDecimal(r.Multiply.Point, "tenant_rule.multiply.point", "multiply points")
	if err != nil {
		return TenantRule{}, err
	}
	rule.Multiply = TenantRuleMultiplyConfig{Amount: amount, Point: point}

	for i, condition := range r.Conditions {
		field := fmt.Sprintf("tenant_rule.conditions[%d]", i)
		value, err := ruleDecimal(condition.Amount, field+".amount",
			fmt.Sprintf("transaction value for rule %d", i+1))
		if err != nil {
			return TenantRule{}, err
		}
		reward, err := ruleDecimal(condition.Point, field+".point",
			fmt.Sprintf("reward points for rule %d", i+1))
		if err != nil {
			return TenantRule{}, err
		}
		rule.Conditions = append(rule.Conditions, TenantRuleCondition{
			// TRIMMED, NOT TRANSLATED. The operator is the ASCII symbol itself;
			// there is no name-to-symbol mapping here, deliberately, because a
			// second spelling is a second thing to keep in step.
			Operator: TenantRuleOperator(strings.TrimSpace(condition.Operator)),
			Amount:   value,
			Point:    reward,
		})
	}
	return rule, nil
}

func ruleDecimal(raw, field, label string) (decimal.Decimal, error) {
	value, err := decimal.NewFromString(strings.TrimSpace(raw))
	if err != nil {
		sentence := fmt.Sprintf("Enter a valid %s.", label)
		return decimal.Decimal{}, apperr.BadRequest(apperr.CodeValidation, sentence).
			WithData(map[string]string{field: sentence})
	}
	return value, nil
}

func settingsResponse(s Settings) SettingsResponse {
	return SettingsResponse{
		TenantRule:            s.TenantRule,
		DefaultBoothAward:     s.DefaultBoothAward,
		DefaultAwardLimit:     s.DefaultAwardLimit,
		DefaultAwardPeriod:    s.DefaultAwardPeriod,
		SocialPointsPerUpload: s.SocialPointsPerUpload,
		SocialUploadLimit:     s.SocialUploadLimit,
	}
}

// RegisterLedgerRoutes mounts the admin's history, its correction, and the
// staff proof read-back (FR-108 to FR-114, FR-094).
//
// Mount on a NAMED group — see RegisterBoothRoutes.
func (h *Handler) RegisterLedgerRoutes(g *echo.Group) {
	g.GET("/admin/ledger", h.ledger)
	g.GET("/admin/ledger/:id/proofs", h.entryProofs)
	g.POST("/admin/points/adjust", h.adjust(false))
}

// proofReadTTL is how long a staff read link lives.
//
// Short on purpose: the link is an unauthenticated address for a private
// object, so its lifetime IS the exposure window (FR-094). Long enough to open
// an image while settling a dispute, short enough that a copied URL in a chat
// message is dead by the time anyone else clicks it.
const proofReadTTL = 5 * time.Minute

// LedgerEntryResponse is one movement.
//
// There is NO amount field, and none can be added — the figure was discarded
// before the transaction row existed (FR-090). A dispute is settled by the
// proof image, not by arithmetic against a stored sum.
type LedgerEntryResponse struct {
	ID    uuid.UUID `json:"id"`
	Email string    `json:"email"`
	// The visitor's display handle (FR-221). An empty string is a handle that
	// was never chosen, never a missing value — a client branching on null to
	// draw an avatar's initials would get it wrong once.
	Username string          `json:"username"`
	Source   string          `json:"source"`
	Delta    decimal.Decimal `json:"delta"`
	Balance  decimal.Decimal `json:"balance_after"`
	Reason   string          `json:"reason"`
	// Null for a VISITOR_SUBMISSION (spec 029): that entry's author is the
	// visitor it credits, not a member of staff.
	Author *string   `json:"created_by"`
	At     time.Time `json:"created_at"`

	TenantName string `json:"tenant_name"`
	BoothName  string `json:"booth_name"`

	// The rule IN FORCE when the figure was produced (FR-104), so the
	// arithmetic stays verifiable after an admin edits the configuration —
	// which is exactly when a dispute arrives. Null for an award or an
	// adjustment, neither of which applies a per-amount rule.
	AppliedStepAmount    *decimal.Decimal `json:"applied_step_amount"`
	AppliedPointsPerStep *decimal.Decimal `json:"applied_points_per_step"`

	// There is NO `has_proof`, removed 2026-09-10 with FR-221. It said whether
	// a per-row proof CONTROL should be drawn, and this screen became read-only
	// — the proof opens from the tenant Overview now, through the unchanged
	// `/admin/ledger/:id/proofs`. `balance_after` above is deliberately KEPT
	// though this screen no longer renders it: it states a ledger FACT (FR-104,
	// FR-106) rather than describing a control (research Decision 15).
}

// LedgerPage is a page of history with its total, for the pager.
func (h *Handler) ledger(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	page := httpx.BindPage(c)
	filter := LedgerFilter{
		Email:    c.QueryParam("email"),
		TenantID: queryUUID(c, "tenant_id"),
		BoothID:  queryUUID(c, "booth_id"),
		Source:   c.QueryParam("source"),
		Query:    httpx.BindSearch(c),
		Limit:    int32(page.Limit()),
		Offset:   int32(page.Offset()),
	}

	rows, total, err := h.svc.Ledger(c.Request().Context(), acting.EventID, filter)
	if err != nil {
		return err
	}

	entries := make([]LedgerEntryResponse, 0, len(rows))
	for _, row := range rows {
		entries = append(entries, LedgerEntryResponse{
			ID: row.ID, Email: row.Email, Username: row.Username,
			Source: row.Source,
			Delta:  row.Delta, Balance: row.Balance,
			Reason: row.Reason, Author: row.Author, At: row.At,
			TenantName: row.TenantName, BoothName: row.BoothName,
			AppliedStepAmount:    row.AppliedStepAmount,
			AppliedPointsPerStep: row.AppliedPointsPerStep,
		})
	}
	// Clamped AFTER the read, against what the filter matched (spec 021 FR-013).
	return httpx.Respond(c, http.StatusOK, httpx.NewPage(entries, page.ClampTo(total), total))
}

// ProofResponse is a short-lived link to one stored proof.
type ProofResponse struct {
	ID          uuid.UUID `json:"id"`
	URL         string    `json:"url"`
	ContentType string    `json:"content_type"`
	// ExpiresIn is stated so a screen can say the link is temporary rather than
	// leaving an admin to discover it by clicking a dead one.
	ExpiresInSeconds int `json:"expires_in_seconds"`
}

func (h *Handler) entryProofs(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	entryID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		// Refused identically to an entry of another event: answering "that is
		// not a UUID" and "that is not yours" differently tells a caller which
		// ids are real.
		return apperr.NotFound(apperr.CodeNotFound, "That movement was not found.")
	}

	proofs, err := h.svc.ProofsFor(c.Request().Context(), acting.EventID, entryID, proofReadTTL)
	if err != nil {
		return err
	}

	out := make([]ProofResponse, 0, len(proofs))
	for _, proof := range proofs {
		out = append(out, ProofResponse{
			ID: proof.ID, URL: proof.URL, ContentType: proof.ContentType,
			ExpiresInSeconds: int(proofReadTTL.Seconds()),
		})
	}
	return httpx.Respond(c, http.StatusOK, out)
}

// AdjustRequestBody is an admin correction.
type AdjustRequestBody struct {
	Email string `json:"email"`
	// Delta is a decimal STRING and is SIGNED. Negative is ordinary: an admin
	// correcting a mis-keyed award takes points away.
	Delta  string `json:"delta"`
	Reason string `json:"reason"`
}

// adjust serves both roles' correction. The Super Admin's names its event in the
// path; the author is the signed-in user either way — see leaderboardScope.
func (h *Handler) adjust(superAdmin bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		acting, err := h.leaderboardScope(c, superAdmin)
		if err != nil {
			return err
		}

		var req AdjustRequestBody
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}

		delta, err := decimal.NewFromString(req.Delta)
		if err != nil {
			return apperr.BadRequest(apperr.CodeValidation, "Enter an amount of points.").
				WithData(map[string]string{"delta": "Enter an amount of points."})
		}
		// Note what is NOT checked HERE: magnitude, sign, or a cap. FR-110 is
		// explicit that there is none, and the control is accountability — the
		// entry names its author — rather than restriction.
		//
		// The two things that ARE refused — a zero delta and a blank reason — live
		// in `Adjust` rather than here, so they hold for every caller and not only
		// for this route. Moved 2026-09-10 when a service-level test showed a zero
		// adjustment committing straight past the handler's guard.

		entry, err := h.svc.Adjust(c.Request().Context(), AdjustRequest{
			EventID: acting.EventID,
			Admin:   acting.UserID,
			Email:   req.Email,
			Delta:   delta,
			Reason:  req.Reason,
		})
		if err != nil {
			return err
		}

		return httpx.Respond(c, http.StatusCreated, LedgerEntryResponse{
			ID: entry.ID, Email: entry.Email, Source: entry.Source,
			Delta: entry.Delta, Balance: entry.BalanceAfter,
			Reason: entry.Reason, At: entry.CreatedAt,
		})
	}
}

// queryUUID reads an optional filter. An unparseable value is ABSENT rather
// than refused: a filter narrows, and the event scope — which is not optional —
// still applies.
func queryUUID(c echo.Context, name string) *uuid.UUID {
	raw := c.QueryParam(name)
	if raw == "" {
		return nil
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return nil
	}
	return &id
}

// queryInt reads a bounded integer, clamping rather than refusing. A caller
// asking for a million rows gets the maximum, which is the answer they can
// actually use.
func queryInt(c echo.Context, name string, fallback, max int) int {
	raw := c.QueryParam(name)
	if raw == "" {
		return fallback
	}
	value, err := strconv.Atoi(raw)
	if err != nil || value < 0 {
		return fallback
	}
	if value > max {
		return max
	}
	return value
}

// RegisterLeaderboardRoutes mounts the ranking and its duration control
// (FR-126, FR-130).
func (h *Handler) RegisterLeaderboardRoutes(g *echo.Group) {
	// A tenant's Overview tab (FR-180). It lives in THIS domain rather than in
	// `auth`, which owns the tenant screens, because it is a ledger read — and a
	// domain never imports another (Principle II). The route sits under
	// `/admin/tenants` because that is the screen it serves; routes describe
	// surfaces, not package boundaries.
	g.GET("/admin/tenants/:id/visitors", h.tenantVisitors)
	// The same tab's LIST, one row per sale (FR-180), and the void that reverses
	// one (FR-184). Both here for the reason above: a sale and its reversal are
	// ledger facts, whatever screen shows them.
	g.GET("/admin/tenants/:id/transactions", h.tenantSales)
	g.POST("/admin/tenants/:id/transactions/:transaction_id/void", h.voidSale)
	// A booth's Activity tab and the removal that reverses one award (FR-186,
	// FR-188). Here for the same reason as the tenant pair above: `auth` owns
	// the booth screens, but an award is a ledger fact.
	//
	// POST, not DELETE. Nothing is deleted — removal APPENDS a compensating
	// entry, and a verb promising otherwise would describe the wrong thing to
	// anyone reading the route table.
	g.GET("/admin/booths/:id/awards", h.boothAwards)
	g.POST("/admin/booths/:id/awards/:entry_id/reverse", h.reverseBoothAward)
	g.GET("/admin/leaderboard", h.leaderboard(false))
	g.GET("/admin/leaderboard/stream", h.leaderboardStream(false))
	g.PUT("/admin/leaderboard", h.setLeaderboardWindow(false))
}

// RegisterSuperAdminLeaderboardRoutes mounts the Super Admin's leaderboard: the
// Admin's ranking, duration, stream and correction, on the event named in the
// path.
//
// The Admin's own routes are no use to this role although it holds them. They
// take the event from the credential, a Super Admin's names none, and every one
// of them would act on `uuid.Nil`. The username reset is not here because it
// already exists — RegisterSuperAdminUsernameResetRoute.
//
// Full paths on `g`: no `/super-admin` prefix, for the reason
// RegisterSuperAdminStoryRoutes gives, and no `/events/:id` sub-group either —
// cmd/api/permissions_test.go reads the literal off each `g.` call, and would
// record a sub-group's routes under a path that does not exist.
func (h *Handler) RegisterSuperAdminLeaderboardRoutes(g *echo.Group) {
	g.GET("/events/:id/leaderboard", h.leaderboard(true))
	g.PUT("/events/:id/leaderboard", h.setLeaderboardWindow(true))
	g.GET("/events/:id/leaderboard/stream", h.leaderboardStream(true))
	g.POST("/events/:id/points/adjust", h.adjust(true))
}

// leaderboardScope is who is acting, and on which event: an Admin's own, from
// the credential, or the one a Super Admin names in the path. It is the only
// difference between the two roles' routes, which is why they share every
// handler behind it rather than being written twice.
//
// ─────────────────────────────────────────────────────────────────────────────
// A NAMED EVENT IS CHECKED TO EXIST, HERE, BEFORE ANYTHING ELSE RUNS.
//
// Nothing downstream refuses an unknown event with an answer worth sending. The
// board read trips over the missing settings row and answers 500; a duration
// cleared on both sides updates no row and answers 500; an adjustment asks
// whether the visitor holds a ticket there and reports that they do not. The
// stream is the worst of them: it writes its 200 before it reads anything, and
// after that no refusal can reach the client — `EventSource` just reconnects to
// an empty stream, forever. Asking once, first, gives all four one honest 404.
//
// ANY STATUS. A duration is set on a draft before it goes on sale, and a
// finished event's board is still the record of who won — so this does not ask
// the event provider, whose question is "is it published".
// ─────────────────────────────────────────────────────────────────────────────
//
// The actor is resolved for both roles, though a Super Admin's carries no
// event: a duration and an adjustment name their author, and that is still the
// person signed in.
func (h *Handler) leaderboardScope(c echo.Context, superAdmin bool) (Acting, error) {
	acting, ok := h.actor(c)
	if !ok {
		return Acting{}, apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}
	if !superAdmin {
		return acting, nil
	}

	eventID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		// The answer an unknown event gets, as resetScope gives it.
		return Acting{}, errEventNotFound()
	}
	if err := h.svc.requireEvent(c.Request().Context(), eventID); err != nil {
		return Acting{}, err
	}
	acting.EventID = eventID
	return acting, nil
}

// RegisterReconcileRoutes mounts the drift check (FR-138).
//
// Super Admin only, and deliberately: it is an operational tool that rebuilds a
// cache, not part of running an event. An admin who suspects a wrong total has
// the ledger, which is the answer to any dispute (FR-139).
func (h *Handler) RegisterReconcileRoutes(g *echo.Group) {
	g.POST("/points/reconcile", h.reconcile)
}

// StandingResponse is one competitor's place.
type StandingResponse struct {
	Rank  int    `json:"rank"`
	Email string `json:"email"`
	// Username is the display handle (FR-169). One address at one event has
	// one, so two tickets held by the same person show the same name.
	Username string `json:"username"`
	// UsernameIsDefault is false when the visitor chose their name, which is
	// when an admin's "Reset username" has something to reset (spec 029 FR-041).
	UsernameIsDefault bool            `json:"username_is_default"`
	Points            decimal.Decimal `json:"points"`
	// LastAt is the tie-break made visible: two equal scores are ordered by who
	// reached it first, and a screen that hid this could not explain the order.
	LastAt time.Time `json:"last_at"`
	// Balance is the ALL-TIME total for this event and is NOT `points`, which
	// counts only what falls inside the leaderboard window (FR-127). The two are
	// identical until a window is set.
	//
	// Carried so the adjustment dialog can refuse a deduction past it before the
	// round trip (FR-110, amended). The endpoint refuses it too — this field is
	// the courtesy, not the rule.
	Balance decimal.Decimal `json:"balance"`
}

// LeaderboardResponse is the screen: a podium, a page of the table, and the
// window both were computed over.
type LeaderboardResponse struct {
	// Podium is the top three and is NEVER filtered by the search (FR-172).
	Podium []StandingResponse `json:"podium"`
	// Standings starts at position 4. The top three are on the podium and
	// appear in the table under no circumstances, search included — so a search
	// matching only a podium competitor returns an empty page, and the screen
	// says why rather than reporting that nobody was found.
	Standings []StandingResponse `json:"standings"`
	// Page, Limit, Total and TotalPages mirror the shared paging envelope
	// (FR-174). Not httpx.Page[T] itself, because this response carries a
	// podium beside its items and that type has room for exactly one list.
	Page       int   `json:"page"`
	Limit      int   `json:"limit"`
	Total      int64 `json:"total"`
	TotalPages int   `json:"total_pages"`
	// From and To are null for an unbounded side — the default all-time
	// ranking, which is a real configuration rather than an unset one.
	From *time.Time `json:"from"`
	To   *time.Time `json:"to"`
}

func (h *Handler) leaderboard(superAdmin bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		acting, err := h.leaderboardScope(c, superAdmin)
		if err != nil {
			return err
		}

		page := httpx.BindPage(c)
		view, err := h.svc.LeaderboardView(c.Request().Context(), acting.EventID, LeaderboardRequest{
			Query:  httpx.BindSearch(c),
			Limit:  page.Limit(),
			Offset: page.Offset(),
		})
		if err != nil {
			return err
		}

		// Clamped AFTER the read, against what the filter actually matched: a
		// stale bookmark on page 9 of a search with two results should report the
		// page it was served, not the one it asked for (spec 021 FR-013).
		served := page.ClampTo(view.Matched)

		return httpx.Respond(c, http.StatusOK, LeaderboardResponse{
			Podium:     standingResponses(view.Podium),
			Standings:  standingResponses(view.Standings),
			Page:       served.Page,
			Limit:      served.Limit(),
			Total:      view.Matched,
			TotalPages: totalPagesOf(view.Matched, served.Limit()),
			From:       view.Window.From,
			To:         view.Window.To,
		})
	}
}

// TenantVisitorResponse is one visitor's activity at a tenant.
//
// Points and NO money, and there is deliberately no field for one: FR-090
// forbids any response returning the amount, and FR-122 makes the organiser's
// view of a merchant a POINTS view. The aggregate behind this reads the ledger,
// which has no amount column — so the rule holds by construction rather than by
// this struct remembering to omit a field.
type TenantVisitorResponse struct {
	Email    string          `json:"email"`
	Username string          `json:"username"`
	Points   decimal.Decimal `json:"points"`
}

// tenantVisitors serves a tenant's Overview tab (FR-180).
func (h *Handler) tenantVisitors(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	tenantID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		// Same answer an unknown tenant gets. Distinguishing a malformed id from
		// a real one that belongs elsewhere would make the refusal an existence
		// oracle (FR-030).
		return apperr.NotFound(apperr.CodeNotFound, "That tenant was not found.")
	}

	page := httpx.BindPage(c)
	visitors, matched, err := h.svc.TenantVisitors(c.Request().Context(), acting.EventID, tenantID,
		LeaderboardRequest{Query: httpx.BindSearch(c), Limit: page.Limit(), Offset: page.Offset()})
	if err != nil {
		return err
	}

	rows := make([]TenantVisitorResponse, 0, len(visitors))
	for _, visitor := range visitors {
		rows = append(rows, TenantVisitorResponse{
			Email: visitor.Email, Username: visitor.Username, Points: visitor.Points,
		})
	}
	return httpx.Respond(c, http.StatusOK, httpx.NewPage(rows, page.ClampTo(matched), matched))
}

// TenantSaleResponse is one row of a tenant's Overview list (FR-180).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE ONLY RESPONSE IN THIS SYSTEM WITH AN `amount` FIELD.
//
// Constitution Principle XI v8.0.0 admits exactly one reader and this is it.
// `no_amount_test.go` asserts the figure is absent from every OTHER shape and
// names this one as the single exception; if a second response grows the field,
// that test is what should stop it.
//
// There is no total, no sum and no average anywhere in the envelope — the page
// carries a COUNT of rows and nothing summed over money. That absence is what
// still keeps merchant revenue invisible.
// ─────────────────────────────────────────────────────────────────────────────
type TenantSaleResponse struct {
	ID uuid.UUID `json:"id"`
	// The ledger entry this sale wrote, so the screen can ask for its receipt
	// through `/admin/ledger/:id/proofs` (FR-094) rather than a second route.
	EntryID   uuid.UUID       `json:"entry_id"`
	CreatedAt time.Time       `json:"created_at"`
	Amount    decimal.Decimal `json:"amount"`
	Points    decimal.Decimal `json:"points"`
	Email     string          `json:"email"`
	Username  string          `json:"username"`
	// Whether a receipt exists, NOT where it is. The address is minted on demand
	// for one row (FR-094), so a list of a hundred sales hands out no
	// credentials at all.
	HasReceipt bool `json:"has_receipt"`
}

// tenantSales serves a tenant's Overview tab: its live sales (FR-180).
func (h *Handler) tenantSales(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	tenantID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		// Same answer an unknown tenant gets — see tenantVisitors above for why
		// distinguishing the two would be an existence oracle (FR-030).
		return apperr.NotFound(apperr.CodeNotFound, "That tenant was not found.")
	}

	page := httpx.BindPage(c)
	sales, matched, err := h.svc.TenantSales(c.Request().Context(), acting.EventID, tenantID,
		LeaderboardRequest{Query: httpx.BindSearch(c), Limit: page.Limit(), Offset: page.Offset()})
	if err != nil {
		return err
	}

	rows := make([]TenantSaleResponse, 0, len(sales))
	for _, sale := range sales {
		rows = append(rows, TenantSaleResponse{
			ID: sale.ID, EntryID: sale.EntryID, CreatedAt: sale.CreatedAt,
			Amount: sale.Amount, Points: sale.Points,
			Email: sale.Email, Username: sale.Username,
			HasReceipt: sale.HasReceipt,
		})
	}
	return httpx.Respond(c, http.StatusOK, httpx.NewPage(rows, page.ClampTo(matched), matched))
}

// voidSale reverses one sale and the points it awarded (FR-184).
//
// Returns NO body beyond the envelope. The screen refetches: a void moves a
// balance and a ranking, and a response describing only the row that changed
// would invite the client to patch its own copy of a total the server owns.
func (h *Handler) voidSale(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	tenantID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.NotFound(apperr.CodeNotFound, "That tenant was not found.")
	}
	saleID, err := uuid.Parse(c.Param("transaction_id"))
	if err != nil {
		return apperr.NotFound(apperr.CodeNotFound, "That sale does not exist at this tenant.")
	}

	if err := h.svc.VoidSale(c.Request().Context(), VoidRequest{
		EventID:  acting.EventID,
		TenantID: tenantID,
		SaleID:   saleID,
		Admin:    acting.UserID,
	}); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]string{"status": "voided"})
}

// BoothAwardResponse is one row of a booth's Activity tab (FR-188).
//
// No amount and no aggregate — unlike a tenant sale there is no monetary figure
// anywhere near a booth award, so nothing here needs bounding.
type BoothAwardResponse struct {
	ID        uuid.UUID       `json:"id"`
	CreatedAt time.Time       `json:"created_at"`
	Points    decimal.Decimal `json:"points"`
	Email     string          `json:"email"`
	Username  string          `json:"username"`
}

// boothAwards serves a booth's Activity tab (FR-188).
//
// NOT CACHED, and the absence is deliberate rather than pending. Principle VII's
// cacheable surfaces are a CLOSED enumeration — events, ticket types, packages,
// orders, attendees, the two master lists, and the per-email point totals
// amendment 6.9.0 admitted. Booths, the ledger and this list are not on it, and
// adding one requires amending the constitution rather than a review.
//
// Worth saying out loud because every neighbouring admin list reaches for
// `cache.Lists`, so "this one forgot" is the obvious reading of an empty
// handler. It did not forget.
func (h *Handler) boothAwards(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	boothID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		// The same answer an unknown booth gets: distinguishing them would make
		// the refusal an existence oracle (FR-030).
		return apperr.NotFound(apperr.CodeNotFound, "That booth was not found.")
	}

	page := httpx.BindPage(c)
	awards, matched, err := h.svc.BoothAwards(c.Request().Context(), acting.EventID, boothID,
		LeaderboardRequest{Query: httpx.BindSearch(c), Limit: page.Limit(), Offset: page.Offset()})
	if err != nil {
		return err
	}

	rows := make([]BoothAwardResponse, 0, len(awards))
	for _, award := range awards {
		rows = append(rows, BoothAwardResponse{
			ID: award.ID, CreatedAt: award.CreatedAt, Points: award.Points,
			Email: award.Email, Username: award.Username,
		})
	}
	return httpx.Respond(c, http.StatusOK, httpx.NewPage(rows, page.ClampTo(matched), matched))
}

// reverseBoothAward removes one award and the points it granted (FR-186).
//
// Returns NO body beyond the envelope, for the reason voidSale gives: the
// removal moves a balance and a ranking, and a response describing only the row
// that changed would invite the client to patch a total the server owns.
func (h *Handler) reverseBoothAward(c echo.Context) error {
	acting, ok := h.actor(c)
	if !ok {
		return apperr.Unauthorized(apperr.CodeUnauthorized, "Sign in to continue.")
	}

	boothID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.NotFound(apperr.CodeNotFound, "That booth was not found.")
	}
	entryID, err := uuid.Parse(c.Param("entry_id"))
	if err != nil {
		return apperr.NotFound(apperr.CodeNotFound, "That award does not exist at this booth.")
	}

	if err := h.svc.ReverseBoothAward(c.Request().Context(), ReverseAwardRequest{
		EventID: acting.EventID,
		BoothID: boothID,
		EntryID: entryID,
		Admin:   acting.UserID,
	}); err != nil {
		return err
	}
	return httpx.Respond(c, http.StatusOK, map[string]string{"status": "reversed"})
}

// standingResponses translates a ranking for the wire.
//
// An empty ranking is an empty ARRAY, never null: a screen rendering an explicit
// empty state (FR-133) should not have to tell the two apart.
func standingResponses(standings []Standing) []StandingResponse {
	rows := make([]StandingResponse, 0, len(standings))
	for _, standing := range standings {
		rows = append(rows, StandingResponse{
			Rank: standing.Rank, Email: standing.Email, Username: standing.Username,
			UsernameIsDefault: !standing.UsernameChosen,
			Points:            standing.Points, LastAt: standing.LastAt,
			Balance: standing.Balance,
		})
	}
	return rows
}

// totalPagesOf rounds up, and is 0 rather than 1 for an empty result — the same
// rule httpx.Page applies, restated here because this response is not one.
func totalPagesOf(total int64, limit int) int {
	if total <= 0 || limit <= 0 {
		return 0
	}
	return int((total + int64(limit) - 1) / int64(limit))
}

// LeaderboardWindowRequest sets the duration. Either bound may be null, meaning
// unbounded on that side.
type LeaderboardWindowRequest struct {
	From *time.Time `json:"from"`
	To   *time.Time `json:"to"`
}

func (h *Handler) setLeaderboardWindow(superAdmin bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		acting, err := h.leaderboardScope(c, superAdmin)
		if err != nil {
			return err
		}

		var req LeaderboardWindowRequest
		if err := c.Bind(&req); err != nil {
			return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
				"The request body could not be parsed.")
		}

		window, err := h.svc.SetLeaderboardWindow(c.Request().Context(),
			acting.EventID, acting.UserID, LeaderboardWindow{From: req.From, To: req.To})
		if err != nil {
			return err
		}
		// No balance moved and no entry changed (FR-131) — which is why this
		// returns the window and nothing else. There is nothing else it touched.
		return httpx.Respond(c, http.StatusOK, LeaderboardWindowRequest{
			From: window.From, To: window.To,
		})
	}
}

// DriftResponse is one total that disagreed.
type DriftResponse struct {
	Email  string          `json:"email"`
	Cached decimal.Decimal `json:"cached"`
	Ledger decimal.Decimal `json:"ledger"`
}

// ReconcileResponse reports what differed and whether the cache was replaced.
type ReconcileResponse struct {
	Checked int             `json:"checked"`
	Drifted []DriftResponse `json:"drifted"`
	Rebuilt bool            `json:"rebuilt"`
}

// ReconcileRequestBody names the event. A Super Admin is bound to none, so it
// must be given — there is nothing to fall back to.
type ReconcileRequestBody struct {
	EventID uuid.UUID `json:"event_id"`
}

func (h *Handler) reconcile(c echo.Context) error {
	var req ReconcileRequestBody
	if err := c.Bind(&req); err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The request body could not be parsed.")
	}
	if req.EventID == uuid.Nil {
		return apperr.BadRequest(apperr.CodeValidation, "Name the event to reconcile.").
			WithData(map[string]string{"event_id": "Name the event to reconcile."})
	}

	result, err := h.svc.Reconcile(c.Request().Context(), req.EventID)
	if err != nil {
		return err
	}

	drifted := make([]DriftResponse, 0, len(result.Drifted))
	for _, drift := range result.Drifted {
		drifted = append(drifted, DriftResponse{
			Email: drift.Email, Cached: drift.Cached, Ledger: drift.Ledger,
		})
	}
	return httpx.Respond(c, http.StatusOK, ReconcileResponse{
		Checked: result.Checked, Drifted: drifted, Rebuilt: result.Rebuilt,
	})
}

// LeaderboardEvent is one server-sent message: the podium as it now stands.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE PODIUM TRAVELS; THE TABLE DOES NOT (spec 027 FR-177).
//
// The podium is three rows and is live in EVERY view, so it rides in the
// payload. The table is paged, searched and filtered — its contents depend on
// the address the browser is on, which this handler does not know and should
// not have to. So the client re-reads the table itself, and only when doing so
// is safe: unfiltered, on page 1. On any other view it shows a cue instead of
// re-sorting rows under the reader.
//
// That split is also why this message carries no `standings`: a field the
// server cannot fill correctly for every subscriber is a field that would be
// wrong for most of them.
// ─────────────────────────────────────────────────────────────────────────────
type LeaderboardEvent struct {
	Podium []StandingResponse `json:"podium"`
}

// leaderboardStream is the live leaderboard (FR-176, FR-177).
//
// Staff-authenticated and event-scoped — from the session for an Admin, from
// the path for a Super Admin — and there is deliberately no public variant. What
// a PUBLIC board may expose is the visitor feature's decision to make (FR-178),
// and publishing the admin shape at an open URL would pre-empt it.
func (h *Handler) leaderboardStream(superAdmin bool) echo.HandlerFunc {
	return func(c echo.Context) error {
		// Resolved BEFORE the headers below. Once the 200 is written, a refusal
		// has nowhere to go — see leaderboardScope for what an unknown event
		// looked like when it was asked afterwards.
		acting, err := h.leaderboardScope(c, superAdmin)
		if err != nil {
			return err
		}

		req := c.Request()
		res := c.Response()
		res.Header().Set(echo.HeaderContentType, "text/event-stream")
		res.Header().Set(echo.HeaderCacheControl, "no-cache")
		res.Header().Set(echo.HeaderConnection, "keep-alive")
		// Nginx and friends buffer proxied responses by default, which turns a
		// stream into one long download that arrives when it ends.
		res.Header().Set("X-Accel-Buffering", "no")
		res.WriteHeader(http.StatusOK)

		signals, unsubscribe := h.svc.Live().Subscribe(acting.EventID)
		defer unsubscribe()

		// The first frame goes out IMMEDIATELY, before anything has moved.
		// Without it a browser that connects to a quiet event sits on whatever
		// the page rendered with, and cannot tell a working stream from a broken
		// one.
		if err := h.writePodium(c, acting.EventID); err != nil {
			return nil
		}

		// A comment frame on a timer. SSE has no application-level ping, and an
		// idle connection is dropped by proxies and by some mobile networks after
		// a minute or two — a colon-prefixed line is ignored by the client and is
		// enough to keep the socket alive.
		heartbeat := time.NewTicker(h.streamHeartbeat)
		defer heartbeat.Stop()

		for {
			select {
			case <-req.Context().Done():
				// The browser went away. Returning unsubscribes through the
				// defer; without it the hub would publish to this channel forever.
				return nil
			case <-heartbeat.C:
				// The sign-in is re-asked on the same beat (spec 030).
				// Authorising once at connect would leave this writing to someone
				// who has since signed out, been deactivated, or had their
				// session ended by a replayed refresh token — for as long as they
				// left the tab open.
				//
				// Closing is the whole remedy: `EventSource` reconnects through
				// the application's route handler, which renews the credential if
				// it can and is refused if it cannot.
				if h.sessionCheck != nil {
					if err := h.sessionCheck(c); err != nil {
						h.log.InfoContext(req.Context(),
							"leaderboard stream closed: sign-in no longer valid")
						return nil
					}
				}
				if _, err := res.Write([]byte(": keep-alive\n\n")); err != nil {
					return nil
				}
				res.Flush()
			case <-signals:
				if err := h.writePodium(c, acting.EventID); err != nil {
					// A write failure means the client is gone. It is not
					// reported as a server error: nothing is wrong here, and the
					// status line has long since been sent anyway.
					return nil
				}
			}
		}
	}
}

// writePodium reads the current top three and sends one frame.
//
// It re-reads rather than being handed data by the publisher, which is what
// keeps ONE query producing the leaderboard. A signal carrying its own copy
// would be a second shape to maintain, and the two would eventually disagree
// about what a standing is.
func (h *Handler) writePodium(c echo.Context, eventID uuid.UUID) error {
	view, err := h.svc.LeaderboardView(c.Request().Context(), eventID, LeaderboardRequest{
		// Limit 1 because the TABLE is not wanted here and zero would be
		// corrected to a default page. The podium comes back regardless — it is
		// not part of the page this limit describes.
		Limit: 1,
	})
	if err != nil {
		return err
	}

	payload, err := json.Marshal(LeaderboardEvent{Podium: standingResponses(view.Podium)})
	if err != nil {
		return err
	}

	if _, err := c.Response().Write([]byte("data: " + string(payload) + "\n\n")); err != nil {
		return err
	}
	// Flushed explicitly. Without this the frame sits in Go's buffer until it
	// fills, which for a payload this small is never.
	c.Response().Flush()
	return nil
}
