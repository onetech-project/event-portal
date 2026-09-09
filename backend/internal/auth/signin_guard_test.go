package auth_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// signInAPI mounts a fake sign-in whose outcome the test dictates. `seen`
// records the body the HANDLER read, which is how the buffering is checked:
// the guard reads the body first, and a handler that then finds it empty would
// turn every sign-in into a 400.
func signInAPI(t *testing.T, lockout *auth.Lockout, outcome func() error) (*echo.Echo, *string) {
	t.Helper()
	var seen string

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	g := e.Group("", auth.GuardSignIn(lockout))
	g.POST("/login", func(c echo.Context) error {
		body, _ := io.ReadAll(c.Request().Body)
		seen = string(body)
		if err := outcome(); err != nil {
			return err
		}
		return c.NoContent(http.StatusOK)
	})
	return e, &seen
}

func signIn(e *echo.Echo, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/login", strings.NewReader(body))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func unauthorized() error {
	return apperr.Unauthorized(apperr.CodeInvalidCredentials, "Email or password is incorrect.")
}

func TestTheHandlerStillReceivesTheBody(t *testing.T) {
	// The guard reads the body to find the identifier. If it does not put it
	// back, every sign-in becomes a 400 and nobody can log in at all.
	e, seen := signInAPI(t, auth.NewLockout(3, time.Minute), func() error { return nil })

	rec := signIn(e, `{"email":"ada@example.com","password":"hunter2"}`)

	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, `{"email":"ada@example.com","password":"hunter2"}`, *seen,
		"the guard consumed the body and did not restore it")
}

func TestRepeatedFailuresLockTheIdentifierOut(t *testing.T) {
	lockout := auth.NewLockout(3, time.Minute)
	e, _ := signInAPI(t, lockout, unauthorized)

	for range 3 {
		require.Equal(t, http.StatusUnauthorized, signIn(e, `{"email":"ada@example.com"}`).Code)
	}

	assert.Equal(t, http.StatusTooManyRequests, signIn(e, `{"email":"ada@example.com"}`).Code)
}

func TestALockedIdentifierIsRefusedEvenWithTheRightPassword(t *testing.T) {
	// The lock is checked BEFORE the handler runs, so a locked account cannot
	// be probed by anyone — including someone who has since guessed correctly.
	lockout := auth.NewLockout(1, time.Minute)
	failing, _ := signInAPI(t, lockout, unauthorized)
	require.Equal(t, http.StatusUnauthorized, signIn(failing, `{"email":"ada@example.com"}`).Code)

	succeeding, reached := signInAPI(t, lockout, func() error { return nil })
	rec := signIn(succeeding, `{"email":"ada@example.com"}`)

	assert.Equal(t, http.StatusTooManyRequests, rec.Code)
	assert.Empty(t, *reached, "a locked identifier reached the sign-in handler")
}

func TestAMalformedBodyDoesNotCountAgainstAnyone(t *testing.T) {
	// Otherwise a client locks an account out with garbage it never had to
	// guess — the lockout becomes a denial-of-service tool aimed at staff.
	lockout := auth.NewLockout(2, time.Minute)
	e, _ := signInAPI(t, lockout, func() error {
		return apperr.BadRequest(apperr.CodeValidation, "Malformed body.")
	})

	for range 5 {
		signIn(e, `{"email":"ada@example.com"}`)
	}

	locked, _ := lockout.Locked("ada@example.com")
	assert.False(t, locked, "a 400 was counted as a failed credential")
}

func TestAServerFailureDoesNotCountAgainstAnyone(t *testing.T) {
	// The server failing to answer is not evidence about the password, and an
	// outage should not lock out every operator who tried during it.
	lockout := auth.NewLockout(2, time.Minute)
	e, _ := signInAPI(t, lockout, func() error {
		return apperr.New(http.StatusServiceUnavailable, apperr.CodeAuthUnavailable, "Not now.")
	})

	for range 5 {
		signIn(e, `{"email":"ada@example.com"}`)
	}

	locked, _ := lockout.Locked("ada@example.com")
	assert.False(t, locked, "a 503 was counted as a failed credential")
}

func TestASuccessfulSignInClearsEarlierFailures(t *testing.T) {
	lockout := auth.NewLockout(3, time.Minute)
	failing, _ := signInAPI(t, lockout, unauthorized)
	signIn(failing, `{"email":"ada@example.com"}`)
	signIn(failing, `{"email":"ada@example.com"}`)

	ok, _ := signInAPI(t, lockout, func() error { return nil })
	require.Equal(t, http.StatusOK, signIn(ok, `{"email":"ada@example.com"}`).Code)

	// Two more failures must not be enough now — the count restarted.
	signIn(failing, `{"email":"ada@example.com"}`)
	signIn(failing, `{"email":"ada@example.com"}`)
	locked, _ := lockout.Locked("ada@example.com")
	assert.False(t, locked, "failures survived a successful sign-in")
}

func TestBothIdentifierFieldsAreCounted(t *testing.T) {
	// Super Admin signs in by email and everyone else by username, so the guard
	// has to recognise either — a lockout that only understood one field would
	// silently protect half the roles.
	lockout := auth.NewLockout(1, time.Minute)
	e, _ := signInAPI(t, lockout, unauthorized)

	require.Equal(t, http.StatusUnauthorized, signIn(e, `{"username":"tenant-01"}`).Code)

	locked, _ := lockout.Locked("tenant-01")
	assert.True(t, locked, "a username sign-in was never counted")
}

func TestADisabledLockoutLetsEverythingThrough(t *testing.T) {
	e, seen := signInAPI(t, auth.NewLockout(0, 0), unauthorized)

	for range 20 {
		require.Equal(t, http.StatusUnauthorized, signIn(e, `{"email":"ada@example.com"}`).Code)
	}
	assert.NotEmpty(t, *seen, "the handler was never reached with the lockout disabled")
}
