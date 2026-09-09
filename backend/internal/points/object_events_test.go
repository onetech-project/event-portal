package points_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

const eventToken = "the-store-token"

func newObjectEventAPI(t *testing.T, f fixture) *echo.Echo {
	t.Helper()
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	points.NewHandler(f.svc, nil, nil).
		WithObjectEvents(eventToken).
		RegisterObjectEventRoute(e)
	return e
}

func postEvent(t *testing.T, e *echo.Echo, body, token string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, points.ObjectEventPath, strings.NewReader(body))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	if token != "" {
		req.Header.Set(echo.HeaderAuthorization, "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func createdEvent(key string, size int64) string {
	return fmt.Sprintf(
		`{"Records":[{"eventName":"s3:ObjectCreated:Post","s3":{"object":{"key":%q,"size":%d}}}]}`,
		key, size)
}

func TestAnAuthenticatedNotificationEnqueuesTheUpload(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := newObjectEventAPI(t, f)

	id, err := f.repo.CreateUpload(t.Context(), "proofs/notified.jpg",
		objectstore.TypeTenantProof, f.cashier, "image/jpeg")
	require.NoError(t, err)

	rec := postEvent(t, e, createdEvent("proofs/notified.jpg", 4096), eventToken)

	assert.Equal(t, http.StatusOK, rec.Code)
	state, _ := f.scanStateOf(t, id)
	assert.Equal(t, int16(1), state, "the notification did not enqueue the upload")
}

/*
The ONE case where a non-200 is correct.

MinIO retries any webhook that does not answer 200, so a refusal it cannot act
on costs repeated deliveries and still leaves the object unqueued. Everything
except a bad token and an unreadable body is therefore answered 200.
*/
func TestANotificationWithoutTheRightTokenIsRefused(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := newObjectEventAPI(t, f)

	for name, token := range map[string]string{
		"no token":    "",
		"wrong token": "not-the-token",
		"near miss":   eventToken + "x",
		// A TRUNCATION, which a prefix comparison would accept. `HasPrefix` in
		// place of an equality check looks harmless and reduces the secret to
		// its first character.
		"a truncation":       eventToken[:4],
		"a single character": eventToken[:1],
	} {
		t.Run(name, func(t *testing.T) {
			rec := postEvent(t, e, createdEvent("proofs/x.jpg", 1), token)
			assert.Equal(t, http.StatusUnauthorized, rec.Code)
		})
	}
}

// Fail CLOSED. This endpoint enqueues work for an unauthenticated caller, so a
// deployment that forgot to configure a secret must refuse everything — the
// opposite default would leave it wide open in exactly that deployment.
func TestAnUnconfiguredTokenRefusesEveryNotification(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	points.NewHandler(f.svc, nil, nil).RegisterObjectEventRoute(e)

	assert.Equal(t, http.StatusUnauthorized,
		postEvent(t, e, createdEvent("proofs/x.jpg", 1), "").Code)
	assert.Equal(t, http.StatusUnauthorized,
		postEvent(t, e, createdEvent("proofs/x.jpg", 1), "anything").Code)

	/*
		The case that actually matters, and the reason the guard exists.

		A caller that read the same empty configuration sends a LITERALLY EMPTY
		bearer: `Authorization: Bearer `. Without the explicit refusal that
		reaches a constant-time comparison of "" against "", which succeeds — so
		an unconfigured deployment would authenticate anyone who asked for
		nothing. Omitting the header entirely is refused by the prefix check
		either way, which is why testing only that proves nothing here.
	*/
	req := httptest.NewRequest(http.MethodPost, points.ObjectEventPath,
		strings.NewReader(createdEvent("proofs/x.jpg", 1)))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	req.Header.Set(echo.HeaderAuthorization, "Bearer ")
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)

	assert.Equal(t, http.StatusUnauthorized, rec.Code,
		"an unconfigured token authenticated an empty bearer")
}

// A DELETE notification must never enqueue anything — least of all the removal
// this service performs itself when it rejects an upload, which would otherwise
// re-queue the row it just settled and loop forever.
func TestADeleteNotificationEnqueuesNothing(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := newObjectEventAPI(t, f)

	id, err := f.repo.CreateUpload(t.Context(), "proofs/removed.jpg",
		objectstore.TypeTenantProof, f.cashier, "image/jpeg")
	require.NoError(t, err)

	body := `{"Records":[{"eventName":"s3:ObjectRemoved:Delete",` +
		`"s3":{"object":{"key":"proofs/removed.jpg","size":0}}}]}`
	rec := postEvent(t, e, body, eventToken)

	assert.Equal(t, http.StatusOK, rec.Code)
	state, _ := f.scanStateOf(t, id)
	assert.Equal(t, int16(0), state, "a delete notification enqueued a scan")
}

// This bucket also holds brand assets and anything an operator uploads by hand,
// so a key matching no row is ordinary. Answering non-200 would spend the
// store's retries on something no retry can change.
func TestAKeyWeNeverMintedIsAcknowledgedRatherThanRefused(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := newObjectEventAPI(t, f)

	rec := postEvent(t, e, createdEvent("brand/some-logo.png", 100), eventToken)

	assert.Equal(t, http.StatusOK, rec.Code)
}

// Same reasoning: a body that will not parse now will not parse on redelivery.
func TestAMalformedNotificationIsAcknowledgedRatherThanRetriedForever(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := newObjectEventAPI(t, f)

	assert.Equal(t, http.StatusOK, postEvent(t, e, `{"Records":`, eventToken).Code)
	assert.Equal(t, http.StatusOK, postEvent(t, e, `not json at all`, eventToken).Code)
}

// S3 percent-encodes object keys in notifications. Our keys are UUID-and-slash
// paths, but the encoding still applies -- and a key that arrives encoded and is
// matched raw matches nothing, so the upload is never verified and nothing says
// so.
func TestAnEncodedKeyStillMatchesItsRow(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := newObjectEventAPI(t, f)

	key := "proofs/" + f.eventID.String() + "/" + f.tenantID.String() + "/photo.jpg"
	id, err := f.repo.CreateUpload(t.Context(), key,
		objectstore.TypeTenantProof, f.cashier, "image/jpeg")
	require.NoError(t, err)

	encoded := strings.ReplaceAll(key, "/", "%2F")
	rec := postEvent(t, e, createdEvent(encoded, 2048), eventToken)

	assert.Equal(t, http.StatusOK, rec.Code)
	state, _ := f.scanStateOf(t, id)
	assert.Equal(t, int16(1), state)
}

// A store batches events, and one unknown key in the batch must not stop the
// known ones being enqueued.
func TestABatchEnqueuesEveryKeyItRecognises(t *testing.T) {
	f := newFixture(t, &noRanking{})
	e := newObjectEventAPI(t, f)

	first, err := f.repo.CreateUpload(t.Context(), "proofs/one.jpg",
		objectstore.TypeTenantProof, f.cashier, "image/jpeg")
	require.NoError(t, err)
	second, err := f.repo.CreateUpload(t.Context(), "proofs/two.jpg",
		objectstore.TypeTenantProof, f.cashier, "image/png")
	require.NoError(t, err)

	body := `{"Records":[` +
		`{"eventName":"s3:ObjectCreated:Post","s3":{"object":{"key":"proofs/one.jpg","size":1}}},` +
		`{"eventName":"s3:ObjectCreated:Put","s3":{"object":{"key":"brand/unknown.png","size":2}}},` +
		`{"eventName":"s3:ObjectCreated:Post","s3":{"object":{"key":"proofs/two.jpg","size":3}}}]}`
	rec := postEvent(t, e, body, eventToken)

	assert.Equal(t, http.StatusOK, rec.Code)
	firstState, _ := f.scanStateOf(t, first)
	secondState, _ := f.scanStateOf(t, second)
	assert.Equal(t, int16(1), firstState)
	assert.Equal(t, int16(1), secondState)
}
