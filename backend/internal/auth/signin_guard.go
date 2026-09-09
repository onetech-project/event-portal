package auth

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// maxSignInBody bounds what the guard will buffer. A sign-in body is two short
// strings; anything larger is not a sign-in attempt, and reading it into memory
// on an unauthenticated surface is how a cheap request becomes an expensive one.
const maxSignInBody = 4 << 10

// GuardSignIn applies account lockout to a sign-in route.
//
// It is MIDDLEWARE rather than a step inside a service, which is what lets one
// implementation cover both the console's existing sign-in and the auth
// domain's replacement without either knowing the lockout exists. It also keeps
// the counting in one place: two services each remembering to call Fail is two
// chances to forget.
//
// # How it decides an attempt failed
//
// A 401 from the handler is a failed credential and counts. A 400 does not — a
// malformed body never presented a credential, and counting it would let a
// client lock an account out with garbage it never had to guess. A 5xx does not
// either: the server failing to answer is not evidence about the password.
func GuardSignIn(lockout *Lockout) echo.MiddlewareFunc {
	return func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c echo.Context) error {
			if !lockout.Enabled() {
				return next(c)
			}

			identifier := identifierFrom(c)
			if identifier == "" {
				// Nothing to count against. Let the handler reject the body on
				// its own terms rather than inventing a key to lock.
				return next(c)
			}

			if locked, remaining := lockout.Locked(identifier); locked {
				return apperr.New(http.StatusTooManyRequests, apperr.CodeRateLimited,
					lockedMessage(remaining))
			}

			err := next(c)
			switch {
			case err == nil && c.Response().Status < http.StatusBadRequest:
				lockout.Succeed(identifier)
			case isCredentialFailure(err):
				lockout.Fail(identifier)
			}
			return err
		}
	}
}

// identifierFrom reads the submitted identifier and PUTS THE BODY BACK, since
// the handler still has to bind it.
//
// Both field names are accepted because the two sign-in surfaces use different
// ones — Super Admin signs in by email, everyone else by username — and the
// lockout must count either. Whichever is present is used verbatim: the guard
// deliberately does not normalise, because it must count exactly what the
// handler will look up.
func identifierFrom(c echo.Context) string {
	req := c.Request()
	if req.Body == nil {
		return ""
	}

	body, err := io.ReadAll(io.LimitReader(req.Body, maxSignInBody))
	if err != nil {
		return ""
	}
	// Restored unconditionally, including on the error paths below: a handler
	// reading an empty body would turn every sign-in into a 400.
	req.Body = io.NopCloser(bytes.NewReader(body))

	var payload struct {
		Email    string `json:"email"`
		Username string `json:"username"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return ""
	}
	if payload.Username != "" {
		return payload.Username
	}
	return payload.Email
}

// isCredentialFailure reports whether an error is the handler saying "wrong
// credential" rather than "bad request" or "I broke".
func isCredentialFailure(err error) bool {
	if err == nil {
		return false
	}
	var appErr *apperr.Error
	if errors.As(err, &appErr) {
		return appErr.HTTPStatus == http.StatusUnauthorized
	}
	// Echo's own error type, for a handler that returned one directly rather
	// than through apperr.
	var echoErr *echo.HTTPError
	if errors.As(err, &echoErr) {
		return echoErr.Code == http.StatusUnauthorized
	}
	return false
}

// lockedMessage says how long the wait is without saying why the account is
// interesting. It reports the same thing for a real account and an invented
// one, which is what stops the lockout becoming the enumeration oracle the
// sign-in refusal is careful not to be.
func lockedMessage(remaining time.Duration) string {
	minutes := int(remaining.Round(time.Minute) / time.Minute)
	if minutes < 1 {
		return "Too many attempts. Try again in a minute."
	}
	if minutes == 1 {
		return "Too many attempts. Try again in 1 minute."
	}
	return "Too many attempts. Try again in " + itoa(minutes) + " minutes."
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	return string(buf[i:])
}
