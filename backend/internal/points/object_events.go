package points

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/labstack/echo/v4"

	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// ObjectEventPath is where the object store posts its notifications.
//
// Absolute, and outside /api/v1, for the same reason the payment callback is:
// the caller is a piece of infrastructure configured with a URL, not a client
// of this API's versioned surface.
const ObjectEventPath = "/v1.0/objectstore/events"

// maxEventBody caps one notification. A store batches events, so this is larger
// than a single record but far below anything that could exhaust the process.
const maxEventBody = 1 << 20

// ErrUnauthenticatedEvent is a notification whose bearer token did not match.
var ErrUnauthenticatedEvent = errors.New("points: object event not authenticated")

// objectEvent is the fragment of S3/MinIO's notification shape this reads.
//
// Deliberately partial. The full payload carries a dozen fields nobody here
// needs, and decoding only the key and the size means a store adding fields
// cannot break this endpoint.
type objectEvent struct {
	Records []struct {
		EventName string `json:"eventName"`
		S3        struct {
			Object struct {
				Key  string `json:"key"`
				Size int64  `json:"size"`
			} `json:"object"`
		} `json:"s3"`
	} `json:"Records"`
}

// RegisterObjectEventRoute mounts the store's notification endpoint.
//
// On the Echo instance rather than a group, like payment's callback: there is
// no user session here and none of the staff middleware applies. Authentication
// is a shared secret checked inside the handler.
func (h *Handler) RegisterObjectEventRoute(e *echo.Echo) {
	e.POST(ObjectEventPath, h.objectEvent)
}

// objectEvent receives one batch of store notifications (FR-157).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE RESPONSE RULE, AND WHY IT IS NARROW.
//
// MinIO retries a webhook that answers non-200, so a refusal it cannot act on
// costs repeated deliveries and still ends with the object unqueued. Non-200 is
// therefore reserved for two cases only: the token did not match, and the body
// could not be read. Everything else — a key we never minted, a redelivery of
// something already verified, an event type we do not care about — is answered
// 200, because a retry would produce the identical outcome.
//
// A key that matches nothing is the ordinary case, not an anomaly: this bucket
// also holds brand assets, and anything else an operator uploads by hand.
// ─────────────────────────────────────────────────────────────────────────────
func (h *Handler) objectEvent(c echo.Context) error {
	ctx := c.Request().Context()

	if !h.authenticEvent(c.Request()) {
		return apperr.Wrap(ErrUnauthenticatedEvent, http.StatusUnauthorized,
			apperr.CodeInvalidSignature, "The notification could not be authenticated.")
	}

	payload, err := io.ReadAll(io.LimitReader(c.Request().Body, maxEventBody))
	if err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation,
			"The notification body could not be read.")
	}

	var batch objectEvent
	if err := json.Unmarshal(payload, &batch); err != nil {
		// 200, not 400. A malformed body will be malformed on every retry, and
		// spending the store's retries on it changes nothing.
		h.log.WarnContext(ctx, "object notification could not be parsed", "error", err.Error())
		return c.NoContent(http.StatusOK)
	}

	now := time.Now()
	for _, record := range batch.Records {
		// Creation only. A delete notification must never enqueue anything —
		// most of all not the removal this service itself performs when it
		// rejects an upload, which would otherwise loop.
		if !strings.HasPrefix(record.EventName, "s3:ObjectCreated:") {
			continue
		}
		key := decodeKey(record.S3.Object.Key)
		size := record.S3.Object.Size
		if _, err := h.svc.RecordUploadLanded(ctx, key, now, &size); err != nil {
			// The only genuinely retryable failure: the database refused. A
			// non-200 here is what makes the store deliver again.
			return err
		}
	}
	return c.NoContent(http.StatusOK)
}

// authenticEvent compares the bearer token in constant time.
//
// An empty configured token refuses everything rather than admitting it. The
// endpoint enqueues work on behalf of an unauthenticated caller, so a missing
// secret must fail closed — the opposite default would leave it wide open in
// exactly the deployment that forgot to set one.
func (h *Handler) authenticEvent(r *http.Request) bool {
	if h.eventToken == "" {
		return false
	}
	const prefix = "Bearer "
	header := r.Header.Get(echo.HeaderAuthorization)
	if len(header) < len(prefix) || !strings.EqualFold(header[:len(prefix)], prefix) {
		return false
	}
	got := strings.TrimSpace(header[len(prefix):])
	return subtle.ConstantTimeCompare([]byte(got), []byte(h.eventToken)) == 1
}

// decodeKey undoes the store's URL encoding of the object key.
//
// S3 notifications percent-encode the key and render spaces as `+`. Our keys
// are UUID-and-slash paths that survive either way, but the decode is not
// optional on that account: a key that fails to decode must be matched as-is
// rather than dropped, since matching is what makes the row findable at all.
func decodeKey(key string) string {
	decoded, err := url.QueryUnescape(key)
	if err != nil {
		return key
	}
	return decoded
}
