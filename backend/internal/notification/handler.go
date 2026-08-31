package notification

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"

	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// Handler exposes the admin resend action over HTTP.
type Handler struct {
	svc *Service
}

// NewHandler builds the notification HTTP handler.
func NewHandler(svc *Service) *Handler {
	return &Handler{svc: svc}
}

// RegisterAdminRoutes mounts the resend endpoint and the two document downloads.
// The caller applies the JWT middleware to the group.
//
// The downloads are GETs because they only read: unlike the resend beside them
// they send no mail and write nothing, so repeating one is harmless (spec 026
// FR-010, FR-011).
func (h *Handler) RegisterAdminRoutes(g *echo.Group) {
	g.POST("/admin/orders/:id/resend-email", h.resend)
	g.GET("/admin/orders/:id/tickets", h.downloadTickets)
	g.GET("/admin/orders/:id/receipt", h.downloadReceipt)
}

// RegisterPublicRoutes mounts the guest-facing resend. The caller supplies the
// cooldown, which is not optional: this endpoint sends mail without
// authentication, so an unbounded one is a way to flood a buyer's inbox.
//
// It is a dependency rather than middleware because the handler needs the number
// the cooldown holds — the remaining seconds go on the accepted answer as well as
// the refused one — and because the body must be understood before any allowance
// is spent, which is the one thing a middleware cannot arrange (FR-021j,
// FR-021k).
// The cooldown is closed over rather than stored on the Handler: the admin resend
// registered above is authenticated and unlimited, and a shared field would leave
// it holding a nil nobody needs.
func (h *Handler) RegisterPublicRoutes(g *echo.Group, cooldown *httpx.Cooldown) {
	g.POST("/ticket/resend-email", func(c echo.Context) error {
		return h.resendPublic(c, cooldown)
	})
}

// resendPublic re-sends a guest their own tickets, identified only by the order
// number in the body's order_id field.
//
// Three rules shape it, and the order of the steps below is the third one.
//
// The body carries nothing but the order number — no address field is read, so no
// caller can redirect the mail to an address of their choosing; the destination is
// always the buyer's stored address (spec 008 FR-024).
//
// Every outcome that names an order answers 202 with the same bytes, so the
// endpoint cannot be used to discover which order numbers exist (spec 008 FR-026);
// a 404 here would be an enumeration oracle. A body that names no order at all is
// outside that rule (FR-021l): refusing it discloses nothing, and answering it as
// "accepted" tells a caller their mail is on its way when nothing was sent.
//
// And the cooldown is consulted after the body and before the lookup. After,
// because a request nobody can key must cost nobody anything (FR-021k). Before,
// because every attempt that names an order spends the window whatever it finds
// there, or probing order numbers would be free (FR-021m).
func (h *Handler) resendPublic(c echo.Context, cooldown *httpx.Cooldown) error {
	ctx := c.Request().Context()

	var req PublicResendRequest
	if err := c.Bind(&req); err != nil || req.OrderID == "" {
		// No allowance is spent here and no bucket is touched. The endpoint holds
		// no shared bucket for requests it could not key: one of those makes a
		// single malformed request a refusal for every other guest.
		h.svc.log.InfoContext(ctx, "public ticket email resend rejected", "outcome", "body unreadable")
		return apperr.BadRequest(apperr.CodeValidation, "order_id is required.")
	}

	allowed, retryAfter := cooldown.Take(req.OrderID)
	seconds := wholeSeconds(retryAfter)
	if !allowed {
		h.svc.log.InfoContext(ctx, "public ticket email resend refused",
			"order_number", req.OrderID, "outcome", "cooldown", "retry_after_seconds", seconds)
		return apperr.New(http.StatusTooManyRequests, apperr.CodeRateLimited,
			PublicResendRateLimitedMessage).
			WithData(PublicRetryAfter{RetryAfterSeconds: seconds})
	}

	// Every return below funnels through this, so no branch can accidentally
	// answer differently and give the outcome away.
	accepted := func() error {
		return httpx.Respond(c, http.StatusAccepted, PublicResendResponse{
			Message:           PublicResendMessage,
			RetryAfterSeconds: seconds,
		})
	}

	orderID, err := h.svc.orders.OrderIDByNumber(ctx, req.OrderID)
	if err != nil {
		// Includes "no such order". Silent to the caller, never to the operator:
		// an outcome that leaves no trace cannot be told apart from a press that
		// never happened (FR-021n).
		h.svc.log.InfoContext(ctx, "public ticket email resend accepted",
			"order_number", req.OrderID, "outcome", "order unknown")
		return accepted()
	}

	// SendTicketEmail already refuses anything that is not PAID, so an unpaid or
	// cancelled order sends nothing and still answers identically.
	if _, err := h.svc.SendTicketEmail(ctx, orderID); err != nil {
		h.svc.log.WarnContext(ctx, "public ticket email resend accepted",
			"order_number", req.OrderID, "outcome", "send failed", "error", err.Error())
		return accepted()
	}

	h.svc.log.InfoContext(ctx, "public ticket email resend accepted",
		"order_number", req.OrderID, "outcome", "delivered")
	return accepted()
}

// wholeSeconds rounds a remaining wait up, so a caller told to wait n seconds is
// never refused again at n. Rounding down would hand every guest one guaranteed
// wasted press.
func wholeSeconds(d time.Duration) int {
	if d <= 0 {
		return 0
	}
	return int(math.Ceil(d.Seconds()))
}

func (h *Handler) resend(c echo.Context) error {
	orderID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation, "id must be a UUID.")
	}

	ctx := c.Request().Context()

	// Read the order first so a missing order is a 404 before any rendering
	// work happens.
	if _, err := h.svc.orders.OrderForDelivery(ctx, orderID); err != nil {
		return err
	}

	// The recipient comes from the send itself rather than being re-derived here,
	// so what the admin is shown is exactly the address that was mailed.
	recipient, err := h.svc.SendTicketEmail(ctx, orderID)
	if err != nil {
		return err
	}

	return httpx.Respond(c, http.StatusOK, ResendResponse{
		Message: "Email resent",
		SentTo:  recipient,
	})
}

// downloadTickets serves an order's e-ticket document (spec 026 US1).
func (h *Handler) downloadTickets(c echo.Context) error {
	return h.download(c, h.svc.TicketsDocument)
}

// downloadReceipt serves an order's payment receipt (spec 026 US2).
func (h *Handler) downloadReceipt(c echo.Context) error {
	return h.download(c, h.svc.ReceiptDocument)
}

// download renders a document as the response body.
//
// READ THIS BEFORE "FIXING" IT: these two routes are the only endpoints in the
// API whose SUCCESS is not the {code, message, data} envelope. A PDF is bytes.
// Enveloping one would mean base64-inflating a document by a third to carry a
// code that is always 200000, and then having the browser decode it back before
// it could be saved. So a 200 here is the raw file.
//
// Errors DO keep the envelope, and that asymmetry is deliberate rather than
// sloppy: the client branches on the numeric code — 401001 to send the operator
// back to the login screen, 400007 to explain that a registration has no receipt
// — and it can only do that if a refusal looks like every other refusal in the
// API. So the exception is exactly one status band wide.
//
// Content-Disposition names the file. The name comes from the document itself,
// which is built in one place for both this route and the email, so the file an
// operator downloads and the file a buyer receives cannot end up named
// differently (FR-008).
func (h *Handler) download(c echo.Context, load func(context.Context, uuid.UUID) (*Attachment, error)) error {
	orderID, err := uuid.Parse(c.Param("id"))
	if err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation, "id must be a UUID.")
	}

	doc, err := load(c.Request().Context(), orderID)
	if err != nil {
		return err
	}

	// Quoted, because an order number is not guaranteed to be free of characters
	// the header's grammar treats as separators.
	c.Response().Header().Set(echo.HeaderContentDisposition,
		fmt.Sprintf("attachment; filename=%q", doc.Filename))
	return c.Blob(http.StatusOK, doc.ContentType, doc.Content)
}
