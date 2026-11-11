package event_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
)

// --- spec 024: the platform master's write path ------------------------------
//
// master_social_media is deliberately NOT truncated between tests — the nine
// seeded rows are a schema contract (migration 000018) and every social test
// leans on them. Anything these tests add therefore has to be taken back out
// again by hand, or the very next test's "there are nine platforms" assertion
// fails as though the migration were broken.

// seededPlatforms is the highest id the migration ships. Rows above it belong to
// whichever test created them.
const seededPlatforms = 9

// newPlatformAPI mounts the admin social surface. actor may be nil, which is the
// unattributed path: adminActor returns nil and the audit column stays NULL.
func newPlatformAPI(t *testing.T, actor func(echo.Context) *string) (*echo.Echo, *testsupport.Pool) {
	t.Helper()
	pool := testsupport.RequirePool(t)

	t.Cleanup(func() {
		ctx := context.Background()
		// Links first: the FK onto the master list is ON DELETE RESTRICT, so a
		// platform this test invented cannot go until the links naming it do.
		_, err := pool.Exec(ctx, `DELETE FROM event_social_media WHERE platform_id > $1`, seededPlatforms)
		require.NoError(t, err)
		_, err = pool.Exec(ctx, `DELETE FROM master_social_media WHERE id > $1`, seededPlatforms)
		require.NoError(t, err)
	})

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(testsupport.DiscardLogger())
	event.NewHandler(event.NewService(pool, event.NewRepository(pool), nil, testsupport.DiscardLogger())).
		WithActor(actor).
		RegisterAdminSocialRoutes(e.Group("/api/v1/super-admin"))
	return e, pool
}

func newSocialService(t *testing.T, pool *testsupport.Pool) *event.Service {
	t.Helper()
	return event.NewService(pool, event.NewRepository(pool), nil, testsupport.DiscardLogger())
}

func platformJSON(name, icon string) string {
	return `{"name":` + quoted(name) + `,"icon":` + quoted(icon) + `}`
}

func quoted(s string) string {
	b, err := json.Marshal(s)
	if err != nil {
		panic(err)
	}
	return string(b)
}

func decodePlatform(t *testing.T, rec *httptest.ResponseRecorder) event.SocialPlatformDTO {
	t.Helper()
	var p event.SocialPlatformDTO
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &p))
	return p
}

func decodePlatforms(t *testing.T, rec *httptest.ResponseRecorder) []event.SocialPlatformDTO {
	t.Helper()
	var ps []event.SocialPlatformDTO
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &ps))
	return ps
}

// createPlatform is the arrange step for tests about something else.
func createPlatform(t *testing.T, e *echo.Echo, name, icon string) event.SocialPlatformDTO {
	t.Helper()
	rec := doJSON(t, e, http.MethodPost, "/api/v1/super-admin/social-media", platformJSON(name, icon))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	return decodePlatform(t, rec)
}

// A new platform is created active, appears in the management list, is editable,
// and — FR-005 — is retired through its active flag rather than deleted.
func TestSocialPlatformCRUDRoundTrips(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)

	created := createPlatform(t, e, "Threads", "brand:instagram")
	assert.Greater(t, created.ID, int16(seededPlatforms), "the identity sequence continues past the seeded rows")
	assert.Equal(t, "Threads", created.Name)
	assert.True(t, created.IsActive, "a new platform is offered immediately")

	rec := doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+itoa(created.ID),
		platformJSON("Threads by Meta", "lucide:link-2"))
	require.Equal(t, http.StatusOK, rec.Code)
	assert.JSONEq(t, `{"code":200000,"message":"Success","data":null}`, rec.Body.String(),
		"content.go's convention: 200 with a null data field, never 204")

	rec = doJSON(t, e, http.MethodGet, "/api/v1/super-admin/social-media", "")
	require.Equal(t, http.StatusOK, rec.Code)
	got := byPlatformID(decodePlatforms(t, rec))
	require.Contains(t, got, created.ID)
	assert.Equal(t, "Threads by Meta", got[created.ID].Name)
	assert.Equal(t, "lucide:link-2", got[created.ID].Icon, "both catalogs are valid for a platform mark")

	// Retirement withholds the platform from the authoring dropdown while the
	// management screen keeps showing it, because restoring it is the only way
	// back and a row it cannot see cannot be restored.
	rec = doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+itoa(created.ID)+"/active",
		`{"is_active":false}`)
	require.Equal(t, http.StatusOK, rec.Code)

	svc := newSocialService(t, pool)
	offered, err := svc.ListSocialPlatforms(context.Background())
	require.NoError(t, err)
	assert.NotContains(t, byPlatformID(offered), created.ID, "a retired platform leaves the dropdown")

	all, err := svc.ListAllSocialPlatforms(context.Background())
	require.NoError(t, err)
	require.Contains(t, byPlatformID(all), created.ID, "and stays on the management screen")
	assert.False(t, byPlatformID(all)[created.ID].IsActive)

	rec = doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+itoa(created.ID)+"/active",
		`{"is_active":true}`)
	require.Equal(t, http.StatusOK, rec.Code)

	offered, err = svc.ListSocialPlatforms(context.Background())
	require.NoError(t, err)
	assert.Contains(t, byPlatformID(offered), created.ID, "restoring puts it back in the dropdown")
}

// The audit columns are written from the injected resolver, and left NULL when
// no resolver is installed. Both halves matter: the handler must not panic
// without one, and must not silently discard one that is present.
func TestSocialPlatformWritesRecordTheActingAdmin(t *testing.T) {
	who := "ops@manjo.test"
	e, pool := newPlatformAPI(t, func(echo.Context) *string { return &who })

	created := createPlatform(t, e, "Bluesky", "lucide:link-2")

	var createdBy string
	require.NoError(t, pool.QueryRow(t.Context(),
		`SELECT created_by FROM master_social_media WHERE id = $1`, created.ID).Scan(&createdBy))
	assert.Equal(t, who, createdBy)

	rec := doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+itoa(created.ID),
		platformJSON("Bluesky Social", "lucide:link-2"))
	require.Equal(t, http.StatusOK, rec.Code)

	var updatedBy *string
	require.NoError(t, pool.QueryRow(t.Context(),
		`SELECT updated_by FROM master_social_media WHERE id = $1`, created.ID).Scan(&updatedBy))
	require.NotNil(t, updatedBy)
	assert.Equal(t, who, *updatedBy)
}

// Without a resolver the write still succeeds; created_by falls back to the
// reserved SYSTEM literal the seeded rows use, rather than an empty string that
// would violate the NOT NULL only by accident.
func TestSocialPlatformCreateWithoutAnActorIsAttributedToSystem(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)

	created := createPlatform(t, e, "Mastodon", "lucide:link-2")

	var createdBy string
	var updatedBy *string
	require.NoError(t, pool.QueryRow(t.Context(),
		`SELECT created_by, updated_by FROM master_social_media WHERE id = $1`, created.ID).
		Scan(&createdBy, &updatedBy))
	assert.Equal(t, "SYSTEM", createdBy)
	assert.Nil(t, updatedBy, "an unattributed write leaves the audit column NULL")
}

// A resolver that cannot name the admin behaves like no resolver at all rather
// than writing an empty string into the audit column.
func TestSocialPlatformCreateWithAnEmptyActorFallsBackToSystem(t *testing.T) {
	empty := ""
	e, pool := newPlatformAPI(t, func(echo.Context) *string { return &empty })

	created := createPlatform(t, e, "Snapchat", "lucide:link-2")

	var createdBy string
	require.NoError(t, pool.QueryRow(t.Context(),
		`SELECT created_by FROM master_social_media WHERE id = $1`, created.ID).Scan(&createdBy))
	assert.Equal(t, "SYSTEM", createdBy)
}

func TestSocialPlatformBodiesAreValidated(t *testing.T) {
	e, _ := newPlatformAPI(t, nil)

	for _, tc := range []struct {
		name string
		body string
		code int
	}{
		{"missing name", `{"name":"  ","icon":"lucide:link-2"}`, 400001},
		{"overlong name", platformJSON(strings.Repeat("x", 101), "lucide:link-2"), 400001},
		{"missing icon", `{"name":"Vero","icon":"   "}`, 400001},
		{"unknown icon", `{"name":"Vero","icon":"brand:not-a-real-mark"}`, 400004},
		{"unknown catalog", `{"name":"Vero","icon":"emoji:sparkles"}`, 400004},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := doJSON(t, e, http.MethodPost, "/api/v1/super-admin/social-media", tc.body)
			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, tc.code, errorBody(t, rec.Body.Bytes()).Code)
		})
	}

	// The same validation runs on update, so an existing row cannot be edited
	// into a state a create would have refused.
	created := createPlatform(t, e, "Vero", "lucide:link-2")
	rec := doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+itoa(created.ID),
		`{"name":"Vero","icon":"brand:not-a-real-mark"}`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, 400004, errorBody(t, rec.Body.Bytes()).Code)

	// A name of exactly 100 characters is the boundary, and is accepted.
	rec = doJSON(t, e, http.MethodPost, "/api/v1/super-admin/social-media",
		platformJSON(strings.Repeat("y", 100), "lucide:link-2"))
	assert.Equal(t, http.StatusCreated, rec.Code, "100 is the limit, not the first value over it")
}

// The name is UNIQUE in the schema. The point of the sentinel is that an
// ordinary authoring collision renders as a 409, not as a 500 carrying a
// postgres constraint name.
func TestSocialPlatformNameMustBeUnique(t *testing.T) {
	e, _ := newPlatformAPI(t, nil)

	created := createPlatform(t, e, "Discord", "lucide:link-2")

	rec := doJSON(t, e, http.MethodPost, "/api/v1/super-admin/social-media",
		platformJSON("Discord", "brand:github"))
	require.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, 409009, errorBody(t, rec.Body.Bytes()).Code)

	// Renaming onto a seeded platform's name collides the same way.
	rec = doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+itoa(created.ID),
		platformJSON("Instagram", "lucide:link-2"))
	require.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, 409009, errorBody(t, rec.Body.Bytes()).Code)

	// And the row is unchanged by the refused rename.
	rec = doJSON(t, e, http.MethodGet, "/api/v1/super-admin/social-media", "")
	assert.Equal(t, "Discord", byPlatformID(decodePlatforms(t, rec))[created.ID].Name)
}

// Names are stored trimmed, so " Kick" and "Kick" are the same platform rather
// than two rows the unique index cannot tell apart.
func TestSocialPlatformNameIsStoredTrimmed(t *testing.T) {
	e, _ := newPlatformAPI(t, nil)

	created := createPlatform(t, e, "  Kick  ", "lucide:link-2")
	assert.Equal(t, "Kick", created.Name)

	rec := doJSON(t, e, http.MethodPost, "/api/v1/super-admin/social-media",
		platformJSON("Kick", "lucide:link-2"))
	assert.Equal(t, http.StatusConflict, rec.Code, "the trimmed name is what the unique index sees")
}

func TestSocialPlatformWritesAnswer404ForAnUnknownPlatform(t *testing.T) {
	e, _ := newPlatformAPI(t, nil)

	rec := doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/32767",
		platformJSON("Ghost", "lucide:link-2"))
	require.Equal(t, http.StatusNotFound, rec.Code)
	assert.Equal(t, 404001, errorBody(t, rec.Body.Bytes()).Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "Social platform")

	rec = doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/32767/active", `{"is_active":false}`)
	require.Equal(t, http.StatusNotFound, rec.Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "Social platform")
}

// The master key is a smallint, so the path parser has more to reject than a
// UUID route does: anything non-numeric, anything at or below zero (the identity
// sequence starts at 1), and anything that overflows int16.
func TestSocialPlatformRoutesRejectAMalformedID(t *testing.T) {
	e, _ := newPlatformAPI(t, nil)

	for _, raw := range []string{"abc", "0", "-1", "40000", "1.5", "%20"} {
		t.Run(raw, func(t *testing.T) {
			rec := doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+raw,
				platformJSON("Ghost", "lucide:link-2"))
			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, 400001, errorBody(t, rec.Body.Bytes()).Code)

			rec = doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+raw+"/active",
				`{"is_active":true}`)
			require.Equal(t, http.StatusBadRequest, rec.Code)
		})
	}
}

// The id is parsed BEFORE the body, so a request that is wrong in both ways
// reports the id rather than the body — the client fixes the route first.
func TestSocialPlatformWritesRejectMalformedJSON(t *testing.T) {
	e, _ := newPlatformAPI(t, nil)
	created := createPlatform(t, e, "Twitch", "lucide:link-2")

	for _, path := range []string{
		"/api/v1/super-admin/social-media/" + itoa(created.ID),
		"/api/v1/super-admin/social-media/" + itoa(created.ID) + "/active",
	} {
		rec := doJSON(t, e, http.MethodPut, path, `{"name":`)
		require.Equal(t, http.StatusBadRequest, rec.Code)
		assert.Equal(t, 400001, errorBody(t, rec.Body.Bytes()).Code)
	}

	rec := doJSON(t, e, http.MethodPost, "/api/v1/super-admin/social-media", `not json`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
}

// FR-005's other half. A retired platform keeps resolving for links already
// saved against it, but must not be choosable for a NEW one — and that is the
// only guard on it, since the row is still there and the FK is still satisfied.
func TestARetiredPlatformCannotBeChosenForANewLinkButKeepsResolving(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-retired", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	created := createPlatform(t, e, "Plurk", "lucide:link-2")

	rec := doJSON(t, e, http.MethodPost, base,
		`{"platform_id":`+itoa(created.ID)+`,"url":"https://plurk.com/manjo"}`)
	require.Equal(t, http.StatusCreated, rec.Code)

	rec = doJSON(t, e, http.MethodPut, "/api/v1/super-admin/social-media/"+itoa(created.ID)+"/active",
		`{"is_active":false}`)
	require.Equal(t, http.StatusOK, rec.Code)

	// The saved link still renders its mark.
	rec = doJSON(t, e, http.MethodGet, base, "")
	require.Equal(t, http.StatusOK, rec.Code)
	var links []socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	require.Len(t, links, 1)
	assert.Equal(t, "Plurk", links[0].PlatformName,
		"a link saved against a withdrawn platform must still resolve (FR-005)")

	// A second event cannot pick it up.
	other := testsupport.SeedEvent(t, pool, "social-retired-other", "PUBLISHED")
	rec = doJSON(t, e, http.MethodPost, "/api/v1/super-admin/events/"+other.ID.String()+"/social-media",
		`{"platform_id":`+itoa(created.ID)+`,"url":"https://plurk.com/other"}`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, 400006, errorBody(t, rec.Body.Bytes()).Code)

	// Nor can the existing link be repointed at it — Update runs the same check.
	rec = doJSON(t, e, http.MethodPut, base+"/"+links[0].ID.String(),
		`{"platform_id":`+itoa(created.ID)+`,"url":"https://plurk.com/moved"}`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, 400006, errorBody(t, rec.Body.Bytes()).Code)
}

// Update validates its body before it touches the database, so a bad URL on a
// link that does not exist reports the URL — and, more importantly, a bad URL on
// a link that DOES exist never reaches the write.
func TestSocialLinkUpdateValidatesBeforeWriting(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-update-validate", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base, `{"platform_id":2,"url":"https://instagram.com/keep"}`)
	require.Equal(t, http.StatusCreated, rec.Code)
	var created socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &created))

	for _, tc := range []struct {
		name string
		body string
		code int
	}{
		{"missing platform", `{"platform_id":0,"url":"https://instagram.com/x"}`, 400001},
		{"missing url", `{"platform_id":2,"url":"   "}`, 400001},
		{"no scheme", `{"platform_id":2,"url":"instagram.com/x"}`, 400005},
		{"no host", `{"platform_id":2,"url":"https://"}`, 400005},
		{"unknown platform", `{"platform_id":999,"url":"https://instagram.com/x"}`, 400006},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := doJSON(t, e, http.MethodPut, base+"/"+created.ID.String(), tc.body)
			require.Equal(t, tc.code/1000, rec.Code)
			assert.Equal(t, tc.code, errorBody(t, rec.Body.Bytes()).Code)
		})
	}

	rec = doJSON(t, e, http.MethodGet, base, "")
	var links []socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	require.Len(t, links, 1)
	assert.Equal(t, "https://instagram.com/keep", links[0].URL, "a refused edit must persist nothing")
}

// Moving a link onto a platform this event already uses is the same collision
// as creating a duplicate, and must answer the same way.
func TestSocialLinkUpdateOntoAnAlreadyLinkedPlatformIs409(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-update-dupe", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base, `{"platform_id":1,"url":"https://wa.me/62811"}`)
	require.Equal(t, http.StatusCreated, rec.Code)
	rec = doJSON(t, e, http.MethodPost, base, `{"platform_id":2,"url":"https://instagram.com/a"}`)
	require.Equal(t, http.StatusCreated, rec.Code)
	var instagram socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &instagram))

	rec = doJSON(t, e, http.MethodPut, base+"/"+instagram.ID.String(),
		`{"platform_id":1,"url":"https://wa.me/62822"}`)
	require.Equal(t, http.StatusConflict, rec.Code)
	assert.Equal(t, 409008, errorBody(t, rec.Body.Bytes()).Code)
}

// The nested routes carry two ids and both are parsed before anything else.
func TestSocialLinkRoutesRejectMalformedIDs(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-bad-ids", "PUBLISHED")

	rec := doJSON(t, e, http.MethodGet, "/api/v1/super-admin/events/not-a-uuid/social-media", "")
	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "event id")

	rec = doJSON(t, e, http.MethodPost, "/api/v1/super-admin/events/not-a-uuid/social-media",
		`{"platform_id":2,"url":"https://instagram.com/x"}`)
	require.Equal(t, http.StatusBadRequest, rec.Code)

	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media/"
	rec = doJSON(t, e, http.MethodPut, base+"not-a-uuid",
		`{"platform_id":2,"url":"https://instagram.com/x"}`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "block id")

	rec = doJSON(t, e, http.MethodDelete, base+"not-a-uuid", "")
	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "block id")
}

func TestSocialLinkWritesRejectMalformedJSON(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-bad-json", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base, `{"platform_id":`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, 400001, errorBody(t, rec.Body.Bytes()).Code)

	rec = doJSON(t, e, http.MethodPut, base+"/"+uuid.NewString(), `{"platform_id":`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
}

// An edit or delete aimed at a link id that never existed is a 404 rather than a
// silent success, so a stale admin tab cannot report a delete that did nothing.
func TestSocialLinkWritesAnswer404ForAnUnknownLink(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-unknown-link", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media/" + uuid.NewString()

	rec := doJSON(t, e, http.MethodPut, base, `{"platform_id":2,"url":"https://instagram.com/x"}`)
	require.Equal(t, http.StatusNotFound, rec.Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "Social link")

	rec = doJSON(t, e, http.MethodDelete, base, "")
	require.Equal(t, http.StatusNotFound, rec.Code)
	assert.Contains(t, errorBody(t, rec.Body.Bytes()).Message, "Social link")
}

// The service refuses an unknown platform up front, so the repository's
// foreign-key mapping is only reachable through the race it exists to cover:
// the platform disappearing between the check and the write. Exercised directly,
// because that window cannot be arranged through the HTTP surface.
func TestTheRepositoryMapsAForeignKeyViolationOntoADomainError(t *testing.T) {
	pool := testsupport.RequirePool(t)
	repo := event.NewRepository(pool)
	ev := testsupport.SeedEvent(t, pool, "social-fk", "PUBLISHED")
	ctx := context.Background()

	_, err := repo.CreateEventSocialLink(ctx, ev.ID,
		event.SocialLinkRequest{PlatformID: 32767, URL: "https://example.com/x"}, nil)
	require.ErrorIs(t, err, event.ErrUnknownSocialPlatform,
		"a raw pg error here would render as a 500 on an ordinary authoring mistake")

	id, err := repo.CreateEventSocialLink(ctx, ev.ID,
		event.SocialLinkRequest{PlatformID: platformInstagram, URL: "https://instagram.com/x"}, nil)
	require.NoError(t, err)

	_, err = repo.UpdateEventSocialLink(ctx, id, ev.ID,
		event.SocialLinkRequest{PlatformID: 32767, URL: "https://example.com/x"}, nil)
	require.ErrorIs(t, err, event.ErrUnknownSocialPlatform)
}

// byPlatformID indexes a platform list so a test can name one row without
// depending on its position.
func byPlatformID(ps []event.SocialPlatformDTO) map[int16]event.SocialPlatformDTO {
	out := make(map[int16]event.SocialPlatformDTO, len(ps))
	for _, p := range ps {
		out[p.ID] = p
	}
	return out
}

func itoa(id int16) string {
	return strconv.Itoa(int(id))
}

// --- spec 029 FR-080: the account the leaderboard's mission names ------------
//
// The mission asks a visitor to follow the event's Instagram and Manjo's. Both
// were LITERALS in a component until now, on a product sold to more than one
// event. The event's half is one of the accounts its organiser already lists,
// marked with `leaderboard`; Manjo's comes from the environment and is not here.

func TestOnlyOneAccountPerEventMayBeTheLeaderboardsIs409(t *testing.T) {
	/*
		THE ASSERTION THIS BLOCK EXISTS FOR, and it is the DATABASE's answer
		rather than a service's: a partial unique index on (event_id) WHERE
		leaderboard. Two admins saving two accounts in the same second would
		both read "none chosen" and both write, and the mission would then name
		whichever row a later query happened to return first.
	*/
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-one-leaderboard", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base,
		`{"platform_id":2,"url":"https://instagram.com/manjo","username":"manjo.expo","leaderboard":true}`)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	// A second account, on a different platform, asking for the same place.
	rec = doJSON(t, e, http.MethodPost, base,
		`{"platform_id":5,"url":"https://tiktok.com/@manjo","username":"manjo.tiktok","leaderboard":true}`)
	assert.Equal(t, http.StatusConflict, rec.Code, rec.Body.String())
	// Its OWN number (spec 026 FR-019b): 409008 is the duplicate-platform
	// refusal, and the console words that one as a platform already linked.
	assert.Equal(t, apperr.Numeric(http.StatusConflict, apperr.CodeLeaderboardAccountTaken), codeFromBody(t, rec))
	assert.Equal(t, 409023, codeFromBody(t, rec))
	// The refusal names the OTHER row: the admin is looking at the one they
	// just ticked, and nothing on it explains the refusal.
	assert.Contains(t, rec.Body.String(), "Another account is already")

	// And the first one still holds the place — a refused write changed nothing.
	rec = doJSON(t, e, http.MethodGet, base, "")
	var links []socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &links))
	require.Len(t, links, 1)
	assert.True(t, links[0].Leaderboard)
	assert.Equal(t, "manjo.expo", links[0].Username)
}

func TestTheLeaderboardsAccountCanBeMovedToAnotherPlatform(t *testing.T) {
	// Turning the first one off frees the place. Without this the rule above
	// would be a one-way door: an organiser who ticked the wrong account could
	// never correct it.
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-move-leaderboard", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base,
		`{"platform_id":2,"url":"https://instagram.com/manjo","username":"manjo.expo","leaderboard":true}`)
	require.Equal(t, http.StatusCreated, rec.Code)
	var first socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &first))

	rec = doJSON(t, e, http.MethodPut, base+"/"+first.ID.String(),
		`{"platform_id":2,"url":"https://instagram.com/manjo","username":"manjo.expo","leaderboard":false}`)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	rec = doJSON(t, e, http.MethodPost, base,
		`{"platform_id":5,"url":"https://tiktok.com/@manjo","username":"manjo.tiktok","leaderboard":true}`)
	assert.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
}

func TestAUsernameIsStoredWithoutItsAtSign(t *testing.T) {
	// Typing the '@' is what anybody naming an account does, and "@manjo.expo"
	// and "manjo.expo" must not become two spellings of one account.
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-handle-sigil", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base,
		`{"platform_id":2,"url":"https://instagram.com/manjo","username":"  @manjo.expo "}`)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var created socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &created))
	assert.Equal(t, "manjo.expo", created.Username)
}

func TestAnAccountWithoutAUsernameCannotBeTheLeaderboards(t *testing.T) {
	// The flag exists to NAME an account. Ticked with no handle, the mission
	// would print "our Instagram" while the console showed the choice as made.
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-flag-needs-handle", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base,
		`{"platform_id":2,"url":"https://instagram.com/manjo","leaderboard":true}`)
	assert.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Contains(t, rec.Body.String(), "username")
}

func TestAMalformedUsernameIsRefusedBeforeItReachesAVisitor(t *testing.T) {
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-handle-shape", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	for _, handle := range []string{"manjo expo", "manjo/expo", strings.Repeat("j", 31)} {
		rec := doJSON(t, e, http.MethodPost, base,
			`{"platform_id":2,"url":"https://instagram.com/manjo","username":"`+handle+`"}`)
		assert.Equal(t, http.StatusBadRequest, rec.Code, handle)
	}
}

func TestAnEventWithNoMarkedAccountIsAnOrdinaryState(t *testing.T) {
	// The ordinary state of a new event, and the page says "our Instagram" for
	// it. A link with no handle at all is equally ordinary: a footer mark needs
	// only a URL.
	e, pool := newPlatformAPI(t, nil)
	ev := testsupport.SeedEvent(t, pool, "social-no-account", "PUBLISHED")
	base := "/api/v1/super-admin/events/" + ev.ID.String() + "/social-media"

	rec := doJSON(t, e, http.MethodPost, base,
		`{"platform_id":2,"url":"https://instagram.com/manjo"}`)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var created socialLinkView
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &created))
	assert.Equal(t, "", created.Username)
	assert.False(t, created.Leaderboard)
}
