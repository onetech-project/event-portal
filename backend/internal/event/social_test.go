package event_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// --- spec 024: per-event social links ----------------------------------------

// Seeded platform ids are a schema contract (migration 000018), so the tests may
// name them. id 1 = WhatsApp is the one the guest header resolves by.
const (
	platformWhatsApp  = 1
	platformInstagram = 2
	platformOther     = 9
)

func newAdminSocialAPI(t *testing.T) (*echo.Echo, *testsupport.Pool) {
	t.Helper()
	pool := testsupport.RequirePool(t)

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	event.NewHandler(event.NewService(pool, event.NewRepository(pool), nil, testsupport.DiscardLogger())).
		RegisterAdminSocialRoutes(e.Group("/api/v1/super-admin"))
	return e, pool
}

// errorBody reads the rendered error envelope. The wire carries only the
// NUMERIC code — the string slug never leaves the process — so tests assert on
// the number, and on the message where two slugs share a number.
func errorBody(t *testing.T, raw []byte) apperr.Body {
	t.Helper()
	var body apperr.Body
	require.NoError(t, json.Unmarshal(raw, &body))
	return body
}

type socialLinkView struct {
	ID           uuid.UUID `json:"id"`
	PlatformID   int16     `json:"platform_id"`
	PlatformName string    `json:"platform_name"`
	Icon         string    `json:"icon"`
	URL          string    `json:"url"`
	// Spec 029 FR-080: the handle the visitor mission names, and the flag
	// marking which of an event's accounts that is.
	Username    string `json:"username"`
	Leaderboard bool   `json:"leaderboard"`
}

// The nine platforms ship with the migration, so the authoring dropdown is
// populated on a fresh deployment with no manual setup (FR-002).
func TestSocialPlatformMasterIsSeededAndServed(t *testing.T) {
	e, _ := newAdminSocialAPI(t)

	rec := doJSON(t, e, http.MethodGet, "/api/v1/super-admin/social-media", "")
	require.Equal(t, http.StatusOK, rec.Code)

	var platforms []event.SocialPlatformDTO
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &platforms))
	require.Len(t, platforms, 9, "eight named platforms plus the Other catch-all")

	byID := map[int16]event.SocialPlatformDTO{}
	for _, p := range platforms {
		byID[p.ID] = p
	}
	assert.Equal(t, "WhatsApp", byID[platformWhatsApp].Name,
		"id 1 must be WhatsApp: the guest header resolves the Help override by id, never by name")
	assert.Equal(t, "brand:whatsapp", byID[platformWhatsApp].Icon)
	assert.Equal(t, "Other", byID[platformOther].Name)
	assert.Equal(t, "lucide:link-2", byID[platformOther].Icon,
		"the catch-all uses a key from the pre-existing catalog, so it renders regardless of the brand catalog")
}

func TestSocialLinkCRUDRoundTripsInPlatformOrder(t *testing.T) {
	e, pool := newAdminSocialAPI(t)
	ev := testsupport.SeedEvent(t, pool, "social-crud", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	// Created out of platform order on purpose: the read must not return save order.
	rec := doJSON(t, e, http.MethodPost, base,
		`{"platform_id":2,"url":"https://instagram.com/manjo"}`)
	require.Equal(t, http.StatusCreated, rec.Code)
	var created socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &created))
	assert.Equal(t, "Instagram", created.PlatformName, "the platform is resolved server-side")
	assert.Equal(t, "brand:instagram", created.Icon)

	rec = doJSON(t, e, http.MethodPost, base, `{"platform_id":1,"url":"https://wa.me/628123456789"}`)
	require.Equal(t, http.StatusCreated, rec.Code)

	rec = doJSON(t, e, http.MethodGet, base, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var links []socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	require.Len(t, links, 2)
	assert.Equal(t, int16(platformWhatsApp), links[0].PlatformID,
		"ordered by the master list's own order, not by save order")
	assert.Equal(t, int16(platformInstagram), links[1].PlatformID)

	// Update answers 200 with a null data field, NOT 204 — content.go's convention.
	rec = doJSON(t, e, http.MethodPut, base+"/"+created.ID.String(),
		`{"platform_id":2,"url":"https://instagram.com/manjo-expo"}`)
	require.Equal(t, http.StatusOK, rec.Code)

	rec = doJSON(t, e, http.MethodGet, base, "")
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	assert.Equal(t, "https://instagram.com/manjo-expo", links[1].URL)

	rec = doJSON(t, e, http.MethodDelete, base+"/"+created.ID.String(), "")
	require.Equal(t, http.StatusOK, rec.Code)

	rec = doJSON(t, e, http.MethodGet, base, "")
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	require.Len(t, links, 1, "the remaining link keeps its place")
	assert.Equal(t, int16(platformWhatsApp), links[0].PlatformID)
}

// FR-014. Two links for one platform would render two identical marks a guest
// cannot tell apart, so the second save is refused rather than silently
// overwriting the first.
func TestSecondLinkForTheSamePlatformIsRefusedWith409008(t *testing.T) {
	e, pool := newAdminSocialAPI(t)
	ev := testsupport.SeedEvent(t, pool, "social-dupe", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base, `{"platform_id":2,"url":"https://instagram.com/a"}`)
	require.Equal(t, http.StatusCreated, rec.Code)

	rec = doJSON(t, e, http.MethodPost, base, `{"platform_id":2,"url":"https://instagram.com/b"}`)
	require.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, 409008, errorBody(t, rec.Body.Bytes()).Code,
		"the sub-code must be registered in apperr.Numeric; an unregistered code renders 409000")

	// The first link is untouched.
	rec = doJSON(t, e, http.MethodGet, base, "")
	var links []socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	require.Len(t, links, 1)
	assert.Equal(t, "https://instagram.com/a", links[0].URL, "the refused save must not overwrite")
}

// FR-015: structural validation only. The system never fetches the URL.
func TestMalformedURLsAreRefusedWith400005(t *testing.T) {
	e, pool := newAdminSocialAPI(t)
	ev := testsupport.SeedEvent(t, pool, "social-url", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	for _, tc := range []struct{ name, body string }{
		{"no scheme", `{"platform_id":2,"url":"instagram.com/manjo"}`},
		{"unsupported scheme", `{"platform_id":2,"url":"javascript:alert(1)"}`},
		{"ftp scheme", `{"platform_id":2,"url":"ftp://example.com/x"}`},
		{"no host", `{"platform_id":2,"url":"https://"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := doJSON(t, e, http.MethodPost, base, tc.body)
			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, 400005, errorBody(t, rec.Body.Bytes()).Code)
		})
	}

	// Nothing was persisted by any of them.
	rec := doJSON(t, e, http.MethodGet, base, "")
	var links []socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	assert.Empty(t, links, "a refused save must persist nothing")
}

// A host that disagrees with the platform is ACCEPTED: the platform selects the
// mark, it does not police the destination. The admin form warns client-side.
func TestAMismatchedHostIsAccepted(t *testing.T) {
	e, pool := newAdminSocialAPI(t)
	ev := testsupport.SeedEvent(t, pool, "social-mismatch", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base, `{"platform_id":2,"url":"https://youtube.com/@someone"}`)
	assert.Equal(t, http.StatusCreated, rec.Code,
		"the API does not police the destination; only the authoring form warns")
}

func TestUnknownPlatformIsRefusedWith400006(t *testing.T) {
	e, pool := newAdminSocialAPI(t)
	ev := testsupport.SeedEvent(t, pool, "social-unknown-platform", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base, `{"platform_id":999,"url":"https://example.com/x"}`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, 400006, errorBody(t, rec.Body.Bytes()).Code)
}

// THE IDOR GUARD. Every per-event query is scoped `WHERE id = $1 AND event_id =
// $2`, so a link id belonging to another event must answer 404 rather than
// become editable. Dropping that predicate silently creates a cross-event write.
func TestALinkFromAnotherEventIs404NotAnEdit(t *testing.T) {
	e, pool := newAdminSocialAPI(t)
	owner := testsupport.SeedEvent(t, pool, "social-owner", "PUBLISHED")
	intruder := testsupport.SeedEvent(t, pool, "social-intruder", "PUBLISHED")

	rec := doJSON(t, e, http.MethodPost, "/api/v1/super-admin/events/"+owner.ID.String()+"/social-media",
		`{"platform_id":2,"url":"https://instagram.com/owner"}`)
	require.Equal(t, http.StatusCreated, rec.Code)
	var created socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &created))

	intruderPath := "/api/v1/super-admin/events/" + intruder.ID.String() + "/social-media/" + created.ID.String()

	rec = doJSON(t, e, http.MethodPut, intruderPath, `{"platform_id":2,"url":"https://instagram.com/stolen"}`)
	require.Equal(t, http.StatusNotFound, rec.Code, "a cross-event edit must be a 404, never an edit")
	// CodeNotFound and CodeEventNotFound BOTH render 404001, so the numeric code
	// cannot tell them apart — the message is the only wire-visible difference,
	// and it is what proves requireEvent is deliberately not called on Update.
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "Social link",
		"a cross-event link id must report the LINK as missing, not the event")

	rec = doJSON(t, e, http.MethodDelete, intruderPath, "")
	require.Equal(t, http.StatusNotFound, rec.Code)

	// The owner's link is untouched.
	rec = doJSON(t, e, http.MethodGet, "/api/v1/super-admin/events/"+owner.ID.String()+"/social-media", "")
	var links []socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	require.Len(t, links, 1)
	assert.Equal(t, "https://instagram.com/owner", links[0].URL)
}

// Create and List DO call requireEvent, so an unknown event is CodeEventNotFound
// there — the distinction clients branch on.
func TestSocialRoutesAnswerEventNotFoundForAnUnknownEvent(t *testing.T) {
	e, _ := newAdminSocialAPI(t)
	base := "/api/v1/super-admin/events/" + uuid.NewString() + "/social-media"

	rec := doJSON(t, e, http.MethodGet, base, "")
	require.Equal(t, http.StatusNotFound, rec.Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "Event not found")

	rec = doJSON(t, e, http.MethodPost, base, `{"platform_id":2,"url":"https://instagram.com/x"}`)
	require.Equal(t, http.StatusNotFound, rec.Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "Event not found")
}

// FR-017: links never block an event delete and never outlive the event.
func TestDeletingAnEventRemovesItsSocialLinks(t *testing.T) {
	e, pool := newAdminSocialAPI(t)
	ev := testsupport.SeedEvent(t, pool, "social-cascade", "PUBLISHED")

	rec := doJSON(t, e, http.MethodPost, "/api/v1/super-admin/events/"+ev.ID.String()+"/social-media",
		`{"platform_id":2,"url":"https://instagram.com/x"}`)
	require.Equal(t, http.StatusCreated, rec.Code)

	_, err := pool.Exec(t.Context(), `DELETE FROM events WHERE id = $1`, ev.ID)
	require.NoError(t, err, "social links must not block an event delete")

	var remaining int
	require.NoError(t, pool.QueryRow(t.Context(),
		`SELECT count(*) FROM event_social_media WHERE event_id = $1`, ev.ID).Scan(&remaining))
	assert.Zero(t, remaining, "the links must not outlive the event")
}
