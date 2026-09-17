package apperr_test

import (
	"errors"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

func TestNewCarriesCodeMessageAndStatus(t *testing.T) {
	err := apperr.New(http.StatusBadRequest, apperr.CodeInsufficientQuota, "not enough tickets left")

	assert.Equal(t, apperr.CodeInsufficientQuota, err.Code)
	assert.Equal(t, "not enough tickets left", err.Message)
	assert.Equal(t, http.StatusBadRequest, err.HTTPStatus)
	assert.Contains(t, err.Error(), apperr.CodeInsufficientQuota)
	assert.Contains(t, err.Error(), "not enough tickets left")
}

func TestWrapPreservesCauseForErrorsIs(t *testing.T) {
	cause := errors.New("boom")

	err := apperr.Wrap(cause, http.StatusBadGateway, apperr.CodePaymentInitiationFailed, "gateway down")

	assert.ErrorIs(t, err, cause)
	assert.Equal(t, http.StatusBadGateway, err.HTTPStatus)
}

func TestAsExtractsAppError(t *testing.T) {
	wrapped := errors.Join(errors.New("context"), apperr.NotFound(apperr.CodeTicketNotFound, "no such ticket"))

	var appErr *apperr.Error
	require.True(t, errors.As(wrapped, &appErr))
	assert.Equal(t, http.StatusNotFound, appErr.HTTPStatus)
	assert.Equal(t, apperr.CodeTicketNotFound, appErr.Code)
}

func TestConstructorsUseTheExpectedStatuses(t *testing.T) {
	tests := []struct {
		name string
		err  *apperr.Error
		want int
	}{
		{"bad request", apperr.BadRequest("X", "m"), http.StatusBadRequest},
		{"unauthorized", apperr.Unauthorized("X", "m"), http.StatusUnauthorized},
		{"not found", apperr.NotFound("X", "m"), http.StatusNotFound},
		{"conflict", apperr.Conflict("X", "m"), http.StatusConflict},
		{"internal", apperr.Internal("X", "m"), http.StatusInternalServerError},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, tc.err.HTTPStatus)
		})
	}
}

// The wire shape is the {code, message, data} envelope (specs/008): a numeric
// code from the registry, a human-readable message, and optional detail data.
func TestResponseShapeIsNumericEnvelope(t *testing.T) {
	body := apperr.BadRequest(apperr.CodeAttendeeCountMismatch, "attendee count mismatch").Response()

	assert.Equal(t, 400001, body.Code)
	assert.Equal(t, "attendee count mismatch", body.Message)
	assert.Nil(t, body.Data)
}

// Registry spot checks (specs/008/contracts/api.md).
func TestNumericRegistry(t *testing.T) {
	tests := []struct {
		status int
		code   string
		want   int
	}{
		{http.StatusBadRequest, apperr.CodeValidation, 400001},
		{http.StatusBadRequest, apperr.CodeInsufficientQuota, 400002},
		{http.StatusBadRequest, apperr.CodeTermsNotAccepted, 400003},
		{http.StatusBadRequest, apperr.CodeUnknownIcon, 400004},
		{http.StatusBadRequest, apperr.CodeInvalidSocialURL, 400005},
		{http.StatusBadRequest, apperr.CodeUnknownSocialPlatform, 400006},
		{http.StatusBadRequest, apperr.CodeRegistrationHasNoReceipt, 400007},
		{http.StatusUnauthorized, apperr.CodeUnauthorized, 401001},
		{http.StatusNotFound, apperr.CodeOrderNotFound, 404001},
		{http.StatusNotFound, apperr.CodeTermsMissing, 404002},
		{http.StatusConflict, apperr.CodeTermsMissing, 409001},
		{http.StatusConflict, apperr.CodeTermsChanged, 409002},
		{http.StatusConflict, apperr.CodeTermsNotRecorded, 409003},
		{http.StatusConflict, apperr.CodePaymentAlreadyStarted, 409004},
		{http.StatusConflict, apperr.CodePaymentNotStarted, 409005},
		{http.StatusGone, apperr.CodeOrderExpired, 410001},
		{http.StatusTooManyRequests, apperr.CodeRateLimited, 429001},
		{http.StatusInternalServerError, apperr.CodeInternal, 500000},
		{http.StatusBadGateway, apperr.CodePaymentInitiationFailed, 502001},
		{http.StatusConflict, apperr.CodePaymentSessionDuplicate, 409006},
		// The 200 band: outcomes a retry cannot change, so the status line stays a
		// success and the sub-code carries the meaning (specs/012 FR-019e, FR-012g).
		{http.StatusOK, apperr.CodeTicketsUnavailable, 200001},
		{http.StatusOK, apperr.CodeNotificationOrderUnknown, 200002},
		{http.StatusOK, apperr.CodeNotificationNotDeposit, 200003},
		{http.StatusOK, apperr.CodeNotificationStatusUnknown, 200004},
		{http.StatusOK, apperr.CodeNotificationContradiction, 200005},
		{http.StatusOK, apperr.CodeNotificationOrderCancelled, 200006},
		// A code nothing declares falls back to status*1000, staying in the
		// scheme. A DECLARED code may not: TestEveryDeclaredCodeIsRegistered.
		{http.StatusConflict, "NOT_A_DECLARED_CODE", 409000},
		// Spec 026 FR-019a/FR-019b, 2026-09-17: four fall-throughs registered,
		// one code given a number of its own, one new code.
		{http.StatusBadRequest, apperr.CodeEventHasOrders, 400008},
		{http.StatusBadRequest, apperr.CodeSlugNotUnique, 400010},
		{http.StatusBadRequest, apperr.CodeOrderNotPaid, 400011},
		{http.StatusUnauthorized, apperr.CodeInvalidCredentials, 401003},
		{http.StatusConflict, apperr.CodePackageCompositionLocked, 409022},
		{http.StatusConflict, apperr.CodeLeaderboardAccountTaken, 409023},
		// Spec 027 FR-143: registered, so the gate keeper's "already used, at
		// <time>" survives the frontend's speakable-code filter.
		{http.StatusConflict, apperr.CodeAlreadyUsed, 409011},
		// 409012 to 409014 existed untested until spec 028 walked past them.
		{http.StatusConflict, apperr.CodeTicketNotAdmitted, 409012},
		{http.StatusConflict, apperr.CodeSaleAlreadyVoided, 409013},
		{http.StatusConflict, apperr.CodeAwardAlreadyReversed, 409014},
		// Spec 028 FR-275: the two leaderboard-window refusals.
		{http.StatusConflict, apperr.CodeLeaderboardNotOpen, 409015},
		{http.StatusConflict, apperr.CodeLeaderboardClosed, 409016},
		// Spec 029: the visitor surface and the story mission.
		{http.StatusBadRequest, apperr.CodeStoryProofMissing, 400009},
		{http.StatusUnauthorized, apperr.CodeVisitorTokenInvalid, 401002},
		{http.StatusNotFound, apperr.CodeVisitorNotRegistered, 404003},
		{http.StatusConflict, apperr.CodeUsernameTaken, 409017},
		{http.StatusConflict, apperr.CodeStorySubmissionsOff, 409018},
		{http.StatusConflict, apperr.CodeStoryDailyLimitReached, 409019},
		{http.StatusConflict, apperr.CodeStoryAlreadySubmitted, 409020},
		{http.StatusConflict, apperr.CodeSubmissionAlreadyReversed, 409021},
		{http.StatusServiceUnavailable, apperr.CodeVisitorSurfaceUnavailable, 503002},
		{http.StatusServiceUnavailable, apperr.CodeObjectStoreUnavailable, 503003},
	}
	for _, tc := range tests {
		t.Run(tc.code, func(t *testing.T) {
			assert.Equal(t, tc.want, apperr.Numeric(tc.status, tc.code))
		})
	}
}

// No two codes in the 400 band render the same number.
//
// Spec 026 was planned against 400004 for REGISTRATION_HAS_NO_RECEIPT, which
// CodeUnknownIcon already held. Numeric would have compiled and returned 400004
// for both, and the per-code table above would have passed for each of them
// separately — a table of independent rows cannot see a collision. A client
// branching on the number would have shown "unknown icon" for a registration's
// missing receipt. This asserts the property the table cannot.
func TestBadRequestCodesAreDistinct(t *testing.T) {
	codes := []string{
		apperr.CodeValidation,
		apperr.CodeInsufficientQuota,
		apperr.CodeTermsNotAccepted,
		apperr.CodeUnknownIcon,
		apperr.CodeInvalidSocialURL,
		apperr.CodeUnknownSocialPlatform,
		apperr.CodeRegistrationHasNoReceipt,
	}

	seen := make(map[int]string, len(codes))
	for _, code := range codes {
		n := apperr.Numeric(http.StatusBadRequest, code)
		if prior, taken := seen[n]; taken {
			t.Errorf("%s and %s both render %d; a client cannot tell them apart", prior, code, n)
			continue
		}
		seen[n] = code
	}
}

// An unregistered code on a 200 renders exactly httpx.SuccessCode.
//
// This is the trap TICKETS_UNAVAILABLE exists to sit outside of, and the reason
// it must be *registered* rather than left to the fallback. Numeric's default is
// status*1000, so any future 200-band code added without a registry arm would
// announce itself as a success — on a status line that is 200 in both cases by
// design (specs/012 FR-019c), so nothing asserting on the status would notice.
// If this assertion ever fails, the fallback changed and that guarantee moved.
func TestUnregisteredCodeOnOKCollidesWithSuccess(t *testing.T) {
	assert.Equal(t, httpx.SuccessCode, apperr.Numeric(http.StatusOK, "ANYTHING_UNREGISTERED"),
		"the fallback collides with success by construction — this is why 200-band codes must be registered")

	assert.NotEqual(t, apperr.Numeric(http.StatusOK, "ANYTHING_UNREGISTERED"),
		apperr.Numeric(http.StatusOK, apperr.CodeTicketsUnavailable),
		"a settle refusal must never render the same code as an acknowledgement")
}

// PAYMENT_ALREADY_STARTED carries the current QR payload so a retry is safe.
func TestWithDataRidesTheEnvelope(t *testing.T) {
	payload := map[string]string{"qr_string": "00020101…"}

	body := apperr.Conflict(apperr.CodePaymentAlreadyStarted, "payment already started").WithData(payload).Response()

	assert.Equal(t, 409004, body.Code)
	assert.Equal(t, payload, body.Data)
}

// BadGateway is the upstream-fault constructor: this system is fine, the
// provider it depends on is not. It exists so a gateway failure never renders as
// a 500, which would point an operator at the wrong system.
func TestBadGatewayReportsAnUpstreamFault(t *testing.T) {
	err := apperr.BadGateway(apperr.CodePaymentInitiationFailed,
		"The payment provider could not be reached.")

	assert.Equal(t, http.StatusBadGateway, err.HTTPStatus)
	assert.Equal(t, apperr.CodePaymentInitiationFailed, err.Code)
	assert.Equal(t, 502001, err.Response().Code,
		"the registry gives the provider fault its own sub-code")
	assert.Equal(t, "The payment provider could not be reached.", err.Response().Message)
	assert.Nil(t, err.Response().Data)
}

// An unregistered code on a 502 still renders inside the scheme rather than
// inventing a sub-code, which is what the default arm of Numeric is for.
func TestBadGatewayWithAnUnregisteredCodeFallsBackToTheStatusBand(t *testing.T) {
	err := apperr.BadGateway("SOMETHING_UPSTREAM", "m")

	assert.Equal(t, 502000, err.Response().Code)
}
