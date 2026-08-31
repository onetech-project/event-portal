package notification_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/admin"
	"github.com/manjo/ticketing/backend/internal/notification"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

func newResendAPI(t *testing.T) (*echo.Echo, deliveryFixture) {
	t.Helper()
	f := newDeliveryFixture(t)

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	// Registered without the JWT middleware: authentication has its own tests in
	// the admin package.
	notification.NewHandler(f.svc).RegisterAdminRoutes(e.Group("/api/v1"))
	return e, f
}

func resend(t *testing.T, e *echo.Echo, orderID string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost,
		"/api/v1/admin/orders/"+orderID+"/resend-email", strings.NewReader(""))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func TestResendEndpointReturns200AndTheRecipient(t *testing.T) {
	e, f := newResendAPI(t)

	rec := resend(t, e, f.orderID.String())

	require.Equal(t, http.StatusOK, rec.Code)

	var body map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	data, ok := body["data"].(map[string]any)
	require.True(t, ok, "resend payload rides the envelope's data field")
	assert.ElementsMatch(t, []string{"message", "sent_to"}, keysOfBody(data))
	assert.Equal(t, "Email resent", data["message"])
	assert.Equal(t, "budi@example.com", data["sent_to"],
		"sent_to is the buyer — the order's sole recipient (spec 011 FR-012)")

	require.Len(t, f.mailer.sent, 1, "exactly one email for the whole order")
	assert.Equal(t, 1, f.orders.markCalled, "a successful resend also sets email_sent")
}

func TestResendEndpointReturns400ForANonPaidOrder(t *testing.T) {
	for _, status := range []string{"PENDING", "CANCELLED", "EXPIRED"} {
		t.Run(status, func(t *testing.T) {
			e, f := newResendAPI(t)
			f.orders.order.Status = status

			rec := resend(t, e, f.orderID.String())

			require.Equal(t, http.StatusBadRequest, rec.Code)

			var body apperr.Body
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeOrderNotPaid), body.Code)
			assert.Empty(t, f.mailer.sent)
		})
	}
}

func TestResendEndpointReturns404ForAnUnknownOrder(t *testing.T) {
	e, f := newResendAPI(t)
	f.orders.getErr = apperr.NotFound(apperr.CodeOrderNotFound, "Order not found.")

	rec := resend(t, e, uuid.New().String())

	assert.Equal(t, http.StatusNotFound, rec.Code)
}

func TestResendEndpointReturns400ForAMalformedID(t *testing.T) {
	e, _ := newResendAPI(t)

	rec := resend(t, e, "not-a-uuid")

	assert.Equal(t, http.StatusBadRequest, rec.Code)
}

// The resend must reuse the stored ticket codes verbatim so a guest's original
// ticket stays valid (specs/003 FR-011).
func TestResendEndpointReproducesTheSameTickets(t *testing.T) {
	e, f := newResendAPI(t)

	require.Equal(t, http.StatusOK, resend(t, e, f.orderID.String()).Code)
	require.Equal(t, http.StatusOK, resend(t, e, f.orderID.String()).Code)

	require.Len(t, f.mailer.sent, 2, "one email per round")
	first, second := f.mailer.sent[0], f.mailer.sent[1]
	assert.Equal(t, first.To, second.To, "the resend reaches the same buyer")
	assert.Equal(t,
		len(first.Attachments[0].Content),
		len(second.Attachments[0].Content),
		"the same codes render the same document; nothing is regenerated")
}

func TestResendEndpointFailsWhenDeliveryFails(t *testing.T) {
	e, f := newResendAPI(t)
	f.mailer.err = assertAnError{}

	rec := resend(t, e, f.orderID.String())

	assert.GreaterOrEqual(t, rec.Code, 500)
	assert.Zero(t, f.orders.markCalled, "a failed resend must not set email_sent")
}

type assertAnError struct{}

func (assertAnError) Error() string { return "smtp refused the message" }

func keysOfBody(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

// ---------------------------------------------------------------------------
// Spec 026: the two document-download routes.
// ---------------------------------------------------------------------------

func download(t *testing.T, e *echo.Echo, orderID, doc string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/orders/"+orderID+"/"+doc, nil)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

// FR-008, FR-009. A success is the raw file, not the envelope — the one place in
// this API where that is true. The attachment header names it, so the operator
// gets an order-identifying filename rather than the URL's last segment.
func TestDownloadEndpointsServeTheRawPDF(t *testing.T) {
	for _, tc := range []struct{ route, filename string }{
		{"tickets", "tickets-ORD-20260731-ABCDEF.pdf"},
		{"receipt", "receipt-ORD-20260731-ABCDEF.pdf"},
	} {
		t.Run(tc.route, func(t *testing.T) {
			e, f := newResendAPI(t)

			rec := download(t, e, f.orderID.String(), tc.route)

			require.Equal(t, http.StatusOK, rec.Code)
			assert.Equal(t, "application/pdf", rec.Header().Get(echo.HeaderContentType))
			assert.Equal(t, `attachment; filename="`+tc.filename+`"`,
				rec.Header().Get(echo.HeaderContentDisposition))
			assert.True(t, strings.HasPrefix(rec.Body.String(), "%PDF-"),
				"the body is the document itself, not an envelope around it")
			// The whole point: a download is not a send.
			assert.Empty(t, f.mailer.sent)
			assert.Zero(t, f.orders.markCalled)
		})
	}
}

// The asymmetry that makes the exception above safe: a REFUSAL still rides the
// envelope, because the client branches on the numeric code to tell a expired
// session from a registration with no receipt.
func TestDownloadRefusalsKeepTheJSONEnvelope(t *testing.T) {
	e, f := newResendAPI(t)
	f.orders.order.IsRegistration = true

	rec := download(t, e, f.orderID.String(), "receipt")

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Contains(t, rec.Header().Get(echo.HeaderContentType), echo.MIMEApplicationJSON)
	assert.Empty(t, rec.Header().Get(echo.HeaderContentDisposition),
		"a refusal must not tell the browser to save the error as a file")

	var body apperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Equal(t, 400007, body.Code)
}

// A registration keeps its e-ticket; only the receipt is refused.
func TestDownloadEndpointServesARegistrationsTickets(t *testing.T) {
	e, f := newResendAPI(t)
	f.orders.order.IsRegistration = true

	rec := download(t, e, f.orderID.String(), "tickets")

	require.Equal(t, http.StatusOK, rec.Code)
	assert.True(t, strings.HasPrefix(rec.Body.String(), "%PDF-"))
}

func TestDownloadEndpointsReturn400ForANonPaidOrder(t *testing.T) {
	for _, route := range []string{"tickets", "receipt"} {
		t.Run(route, func(t *testing.T) {
			e, f := newResendAPI(t)
			f.orders.order.Status = "PENDING"

			rec := download(t, e, f.orderID.String(), route)

			require.Equal(t, http.StatusBadRequest, rec.Code)
			var body apperr.Body
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeOrderNotPaid), body.Code)
		})
	}
}

func TestDownloadEndpointsReturn404ForAnUnknownOrder(t *testing.T) {
	for _, route := range []string{"tickets", "receipt"} {
		t.Run(route, func(t *testing.T) {
			e, f := newResendAPI(t)
			f.orders.getErr = apperr.NotFound(apperr.CodeOrderNotFound, "Order not found.")

			rec := download(t, e, uuid.New().String(), route)

			assert.Equal(t, http.StatusNotFound, rec.Code)
		})
	}
}

func TestDownloadEndpointsReturn400ForAMalformedID(t *testing.T) {
	for _, route := range []string{"tickets", "receipt"} {
		t.Run(route, func(t *testing.T) {
			e, _ := newResendAPI(t)

			rec := download(t, e, "not-a-uuid", route)

			assert.Equal(t, http.StatusBadRequest, rec.Code)
		})
	}
}

// FR-010. Repeating a download changes nothing — no mail, no email_sent, and the
// resend beside it stays armed.
func TestRepeatedDownloadsChangeNothing(t *testing.T) {
	e, f := newResendAPI(t)

	for i := 0; i < 3; i++ {
		require.Equal(t, http.StatusOK, download(t, e, f.orderID.String(), "tickets").Code)
		require.Equal(t, http.StatusOK, download(t, e, f.orderID.String(), "receipt").Code)
	}

	assert.Empty(t, f.mailer.sent)
	assert.Zero(t, f.orders.markCalled)
}

// ---------------------------------------------------------------------------
// Spec 026 US3: authenticated access only.
//
// The routes get their 401 by being mounted on the JWT-protected admin group in
// the composition root, not from anything in this handler — so what these tests
// check is that the mounting is right and that a refusal leaks no document. They
// wire the REAL RequireAuth middleware rather than a stand-in: a fake that always
// refuses would pass here while the routes sat unprotected in production.
//
// Importing internal/admin from a _test file is the exemption cmd/api's
// TestNoDomainImportsAnotherDomain grants explicitly ("test files legitimately
// wire domains together"); handler.go itself imports no other domain.
// ---------------------------------------------------------------------------

func newGuardedAPI(t *testing.T) (*echo.Echo, deliveryFixture) {
	t.Helper()
	f := newDeliveryFixture(t)

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	guarded := e.Group("/api/v1",
		admin.RequireAuth(admin.NewTokenIssuer("test-secret", time.Hour)))
	notification.NewHandler(f.svc).RegisterAdminRoutes(guarded)
	return e, f
}

// FR-013. No session, a malformed header, and a forged token are each refused —
// and none of them returns a single byte of the document.
func TestDownloadEndpointsRefuseAnUnauthenticatedRequest(t *testing.T) {
	headers := map[string]string{
		"no header at all":                  "",
		"not a bearer scheme":               "Basic YWRtaW46YWRtaW4=",
		"bearer, empty token":               "Bearer ",
		"a token signed by no one we trust": "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhZG1pbiJ9.not-our-signature",
	}

	for _, route := range []string{"tickets", "receipt"} {
		for name, header := range headers {
			t.Run(route+"/"+name, func(t *testing.T) {
				e, f := newGuardedAPI(t)

				req := httptest.NewRequest(http.MethodGet,
					"/api/v1/admin/orders/"+f.orderID.String()+"/"+route, nil)
				if header != "" {
					req.Header.Set(echo.HeaderAuthorization, header)
				}
				rec := httptest.NewRecorder()
				e.ServeHTTP(rec, req)

				require.Equal(t, http.StatusUnauthorized, rec.Code)

				var body apperr.Body
				require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
				assert.Equal(t, apperr.Numeric(http.StatusUnauthorized, apperr.CodeUnauthorized), body.Code)

				// The refusal must be a refusal, not a document with a 401 on it.
				assert.NotContains(t, rec.Body.String(), "%PDF-",
					"an unauthenticated caller must receive no document bytes")
				assert.Empty(t, rec.Header().Get(echo.HeaderContentDisposition))
			})
		}
	}
}

// The guard is what refuses, not a missing order: a valid session reaches the
// handler through exactly the same wiring.
func TestDownloadEndpointsServeAnAuthenticatedRequest(t *testing.T) {
	e, f := newGuardedAPI(t)
	token, _, err := admin.NewTokenIssuer("test-secret", time.Hour).Issue(uuid.New(), "ops@example.com")
	require.NoError(t, err)

	req := httptest.NewRequest(http.MethodGet,
		"/api/v1/admin/orders/"+f.orderID.String()+"/tickets", nil)
	req.Header.Set(echo.HeaderAuthorization, "Bearer "+token)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	require.Equal(t, http.StatusOK, rec.Code)
	assert.True(t, strings.HasPrefix(rec.Body.String(), "%PDF-"))
}

// An expired session is refused like any other invalid one. Issued with a
// negative TTL so it is already past by the time it is presented.
func TestDownloadEndpointsRefuseAnExpiredSession(t *testing.T) {
	e, f := newGuardedAPI(t)
	expired, _, err := admin.NewTokenIssuer("test-secret", -time.Hour).Issue(uuid.New(), "ops@example.com")
	require.NoError(t, err)

	req := httptest.NewRequest(http.MethodGet,
		"/api/v1/admin/orders/"+f.orderID.String()+"/receipt", nil)
	req.Header.Set(echo.HeaderAuthorization, "Bearer "+expired)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusUnauthorized, rec.Code)
	assert.NotContains(t, rec.Body.String(), "%PDF-")
}

// FR-015. An authenticated operator asking for an order that does not exist gets
// a plain 404 — the same answer for "never existed" as for "not yours", so the
// route cannot be walked to learn which order ids are real.
func TestDownloadEndpointsDiscloseNothingAboutAnUnknownOrder(t *testing.T) {
	for _, route := range []string{"tickets", "receipt"} {
		t.Run(route, func(t *testing.T) {
			e, f := newGuardedAPI(t)
			f.orders.getErr = apperr.NotFound(apperr.CodeOrderNotFound, "Order not found.")
			token, _, err := admin.NewTokenIssuer("test-secret", time.Hour).Issue(uuid.New(), "ops@example.com")
			require.NoError(t, err)

			req := httptest.NewRequest(http.MethodGet,
				"/api/v1/admin/orders/"+uuid.New().String()+"/"+route, nil)
			req.Header.Set(echo.HeaderAuthorization, "Bearer "+token)
			rec := httptest.NewRecorder()
			e.ServeHTTP(rec, req)

			require.Equal(t, http.StatusNotFound, rec.Code)

			var body apperr.Body
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			assert.Equal(t, apperr.Numeric(http.StatusNotFound, apperr.CodeOrderNotFound), body.Code)
			assert.Equal(t, "Order not found.", body.Message,
				"the message says the order was not found and nothing else")
			assert.Nil(t, body.Data)
		})
	}
}
