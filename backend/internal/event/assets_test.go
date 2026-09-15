package event_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
The two brand-image surfaces, and WHICH EVENT each one writes to (spec 027
FR-252, FR-253).

═══════════════════════════════════════════════════════════════════════════════
THE ONLY THING UNDER TEST HERE IS WHERE THE EVENT ID COMES FROM.

There are two mounts for the same two writes, and they differ in exactly one
respect:

  - The Admin's `/admin/brand/:kind` reads the event from the SESSION. There is
    no id in that URL at all, which is what makes another event's branding
    unaddressable from the Admin workspace.
  - The Super Admin's `/events/:id/brand/:kind` reads it from the PATH, because
    that role operates across events and has no event in their session.

If the second one ever read the session instead, a Super Admin would silently
overwrite the branding of whichever event happened to be in their token — or of
no event at all. If the first ever grew an id, the containment the Admin surface
is built on would be gone. Neither failure raises an error; both just write to
the wrong row. So the store and the uploads table are FAKES that record the id
they were handed, because the id is the assertion.

What is deliberately NOT here: whether either route is reachable by a given
role. That is a permission-seed question and `cmd/api/permissions_test.go`
answers it in both directions.
═══════════════════════════════════════════════════════════════════════════════
*/

// recordingProofs is a store that mints without dialing anything, and remembers
// which event it was asked to mint for.
type recordingProofs struct {
	objectstore.NoOp
	specs []objectstore.UploadSpec
}

func (r *recordingProofs) Enabled() bool { return true }

func (r *recordingProofs) MintUpload(_ context.Context, spec objectstore.UploadSpec) (objectstore.UploadCredential, error) {
	r.specs = append(r.specs, spec)
	return objectstore.UploadCredential{
		Key:    fmt.Sprintf("brand/%s.png", spec.EventID),
		URL:    "https://store.example/bucket",
		Fields: map[string]string{"key": fmt.Sprintf("brand/%s.png", spec.EventID)},
	}, nil
}

func (r *recordingProofs) PublicURL(key string) (string, bool) {
	return "https://cdn.example/" + key, true
}

// recordingAssets is the `uploads` hop, remembering who was recorded and what
// was attached to which event.
type recordingAssets struct {
	recordedBy  []uuid.UUID
	replacedFor []uuid.UUID
	current     string
}

func (r *recordingAssets) Record(_ context.Context, _ string, _ objectstore.Type, createdBy uuid.UUID, _ string) (uuid.UUID, error) {
	r.recordedBy = append(r.recordedBy, createdBy)
	return uuid.New(), nil
}

func (r *recordingAssets) Replace(_ context.Context, _ objectstore.Type, eventID, _ uuid.UUID, _ *int64) error {
	r.replacedFor = append(r.replacedFor, eventID)
	r.current = fmt.Sprintf("brand/%s.png", eventID)
	return nil
}

func (r *recordingAssets) Current(_ context.Context, _ objectstore.Type, _ uuid.UUID) (string, bool, error) {
	if r.current == "" {
		return "", false, nil
	}
	return r.current, true, nil
}

// brandAPI mounts the brand surfaces over the two fakes.
//
// NO DATABASE. Every path these routes take runs entirely through `brandStore`
// and `brandAssets`, so a pool would only be a slower way to reach the same
// assertion — and `testsupport.RequirePool` TRUNCATES, which would make this
// file unable to run beside anything.
//
// `superAdmin` selects which mounts exist, so the same helper serves the RED
// case: with it false, the Super Admin's path is not mounted and must 404. That
// is the state the whole application was in before this route was added, kept
// here as a test rather than as a memory.
func brandAPI(t *testing.T, superAdmin bool) (*echo.Echo, *recordingProofs, *recordingAssets, uuid.UUID, uuid.UUID) {
	t.Helper()

	sessionEvent := uuid.New()
	sessionActor := uuid.New()
	store := &recordingProofs{}
	assets := &recordingAssets{}

	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))

	h := event.NewHandler(event.NewService(nil, nil, nil, nil).
		WithBrandAssets(assets, store))

	// The event ADMIN's actor: an event and a user.
	actor := func(echo.Context) (uuid.UUID, uuid.UUID, bool) {
		return sessionEvent, sessionActor, true
	}
	/*
		═════════════════════════════════════════════════════════════════════════
		THE SUPER ADMIN'S UPLOADER, AND IT IS A DIFFERENT FUNCTION ON PURPOSE.

		A Super Admin ADMINISTERS NO EVENT, so the real `BrandActor` reports
		not-ok for them and hands back two nil UUIDs. This file used to pass the
		Admin's actor to both mounts, which modelled a Super Admin who somehow
		had an event in their session — so the handler's nil-id path was never
		executed and every test passed while the running application failed at
		`uploads_created_by_fkey`. Found by the acceptance suite, 2026-09-12.
		═════════════════════════════════════════════════════════════════════════
	*/
	uploader := func(echo.Context) (uuid.UUID, bool) {
		return sessionActor, true
	}
	g := e.Group("/api/v1")
	h.RegisterAssetRoutes(g, actor)
	if superAdmin {
		h.RegisterSuperAdminAssetRoutes(g, uploader)
	}
	return e, store, assets, sessionEvent, sessionActor
}

func brandReq(t *testing.T, e *echo.Echo, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	if body == "" {
		req := httptest.NewRequest(method, path, nil)
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, req)
		return rec
	}
	req := httptest.NewRequest(method, path, bytes.NewReader([]byte(body)))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

// TestTheSuperAdminMintsAnUploadForTheEventInThePath is the whole point of the
// second mount: the id in the URL decides, not the session.
func TestTheSuperAdminMintsAnUploadForTheEventInThePath(t *testing.T) {
	e, store, assets, sessionEvent, sessionActor := brandAPI(t, true)
	other := uuid.New()

	rec := brandReq(t, e, http.MethodPost,
		"/api/v1/events/"+other.String()+"/brand/banner/upload",
		`{"content_type":"image/png"}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Len(t, store.specs, 1)
	assert.Equal(t, other, store.specs[0].EventID,
		"the event must come from the path — the session's event is a different one")
	assert.NotEqual(t, sessionEvent, store.specs[0].EventID)
	assert.Equal(t, objectstore.TypeEventBanner, store.specs[0].Type)

	// The ACTOR is still the session's. Only the event moved to the path: who
	// uploaded is recorded on the upload row and no URL may claim to be someone.
	require.Len(t, assets.recordedBy, 1)
	assert.Equal(t, sessionActor, assets.recordedBy[0])
}

// TestTheSuperAdminAttachesAnAssetToTheEventInThePath is the same property on
// the write that actually changes what a guest sees.
func TestTheSuperAdminAttachesAnAssetToTheEventInThePath(t *testing.T) {
	e, _, assets, sessionEvent, _ := brandAPI(t, true)
	other := uuid.New()

	rec := brandReq(t, e, http.MethodPut,
		"/api/v1/events/"+other.String()+"/brand/logo",
		fmt.Sprintf(`{"upload_id":"%s"}`, uuid.New()))

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Len(t, assets.replacedFor, 1)
	assert.Equal(t, other, assets.replacedFor[0])
	assert.NotEqual(t, sessionEvent, assets.replacedFor[0])

	var body struct {
		Data event.BrandAssetResponse `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Contains(t, body.Data.URL, other.String(),
		"the address returned must be the one just written, not the session event's")
}

// TestAMintWithNoSignedInAccountIsRefused covers the path the fake used to hide.
//
// `uploads.created_by` is a foreign key. Falling through with a nil id fails at
// the DATABASE with a constraint violation naming a table — a 500 nowhere near
// the session that was actually missing.
func TestAMintWithNoSignedInAccountIsRefused(t *testing.T) {
	t.Helper()
	store := &recordingProofs{}
	assets := &recordingAssets{}
	e := echo.New()
	e.HTTPErrorHandler = httpx.ErrorHandler(logger.NewWithWriter(&bytes.Buffer{}, logger.LevelError))
	h := event.NewHandler(event.NewService(nil, nil, nil, nil).
		WithBrandAssets(assets, store))
	h.RegisterSuperAdminAssetRoutes(e.Group("/api/v1"),
		func(echo.Context) (uuid.UUID, bool) { return uuid.Nil, false })

	rec := brandReq(t, e, http.MethodPost,
		"/api/v1/events/"+uuid.New().String()+"/brand/banner/upload",
		`{"content_type":"image/png"}`)

	assert.Equal(t, http.StatusForbidden, rec.Code)
	assert.Empty(t, store.specs, "nothing may be minted without an actor to record it against")
	assert.Empty(t, assets.recordedBy)
}

// TestTheAdminBrandUploadStillComesFromTheSession pins the FIRST mount, which
// this change must not have touched.
func TestTheAdminBrandUploadStillComesFromTheSession(t *testing.T) {
	e, store, _, sessionEvent, _ := brandAPI(t, true)

	rec := brandReq(t, e, http.MethodPost, "/api/v1/admin/brand/banner/upload",
		`{"content_type":"image/png"}`)

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	require.Len(t, store.specs, 1)
	assert.Equal(t, sessionEvent, store.specs[0].EventID)
}

// TestTheAdminMountAloneDoesNotAnswerAtAnEventPath is the RED case, made
// permanent.
//
// Before the Super Admin routes existed this is how the running application
// behaved, and it is why the event form's banner dropzone had nothing behind it.
// Mounting only the Admin routes reproduces that exactly — so if someone later
// deletes `RegisterSuperAdminAssetRoutes`, the tests above fail rather than
// quietly passing against a route that answers for the wrong reason.
func TestTheAdminMountAloneDoesNotAnswerAtAnEventPath(t *testing.T) {
	e, store, assets, _, _ := brandAPI(t, false)
	other := uuid.New()

	upload := brandReq(t, e, http.MethodPost,
		"/api/v1/events/"+other.String()+"/brand/banner/upload",
		`{"content_type":"image/png"}`)
	attach := brandReq(t, e, http.MethodPut,
		"/api/v1/events/"+other.String()+"/brand/logo",
		fmt.Sprintf(`{"upload_id":"%s"}`, uuid.New()))

	read := brandReq(t, e, http.MethodGet,
		"/api/v1/events/"+other.String()+"/brand/logo", "")

	assert.Equal(t, http.StatusNotFound, upload.Code)
	assert.Equal(t, http.StatusNotFound, attach.Code)
	assert.Equal(t, http.StatusNotFound, read.Code)
	assert.Empty(t, store.specs, "nothing may be minted through a route that does not exist")
	assert.Empty(t, assets.replacedFor)
}

// TestTheSuperAdminReadsAnyEventsCurrentAsset is the read that 000049 left out
// on a false premise: the event payload carries neither object key, so without
// this a Super Admin could upload a logo and never see the one already there.
func TestTheSuperAdminReadsAnyEventsCurrentAsset(t *testing.T) {
	e, _, assets, _, _ := brandAPI(t, true)
	other := uuid.New()

	// Nothing attached yet: a 200 with a null URL, not a 404. "None" is an
	// answer to "what is the branding".
	empty := brandReq(t, e, http.MethodGet,
		"/api/v1/events/"+other.String()+"/brand/logo", "")
	require.Equal(t, http.StatusOK, empty.Code, empty.Body.String())

	require.NoError(t, assets.Replace(context.Background(),
		objectstore.TypeEventLogo, other, uuid.New(), nil))

	rec := brandReq(t, e, http.MethodGet,
		"/api/v1/events/"+other.String()+"/brand/logo", "")

	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var body struct {
		Data event.BrandAssetResponse `json:"data"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	assert.Contains(t, body.Data.URL, other.String())
}

// TestTheSuperAdminBrandRouteRefusesAnUnknownKind mirrors the Admin surface's
// refusal, so the two answer alike.
func TestTheSuperAdminBrandRouteRefusesAnUnknownKind(t *testing.T) {
	e, store, _, _, _ := brandAPI(t, true)

	rec := brandReq(t, e, http.MethodPost,
		"/api/v1/events/"+uuid.New().String()+"/brand/sponsor/upload",
		`{"content_type":"image/png"}`)

	assert.Equal(t, http.StatusNotFound, rec.Code)
	// ASSERT THE MESSAGE, not just the status. A route that does not exist also
	// answers 404, so a status-only assertion here would pass just as happily
	// against no route at all — measured: gutting the registration left this one
	// test green while its four neighbours went red.
	assert.Contains(t, rec.Body.String(), "There is no such brand image",
		"this must be the handler refusing the kind, not echo refusing the path")
	assert.Empty(t, store.specs)
}

// TestTheSuperAdminBrandRouteRefusesAnUnparseableEvent stops a malformed id
// reaching the store as a zero UUID, which would read like a real event.
func TestTheSuperAdminBrandRouteRefusesAnUnparseableEvent(t *testing.T) {
	e, store, _, _, _ := brandAPI(t, true)

	rec := brandReq(t, e, http.MethodPost, "/api/v1/events/not-a-uuid/brand/banner/upload",
		`{"content_type":"image/png"}`)

	assert.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Empty(t, store.specs)
}

// TestAttachingWithNoUploadIsRefused stops a PUT with an empty body silently
// clearing the event's asset.
func TestAttachingWithNoUploadIsRefused(t *testing.T) {
	e, _, assets, _, _ := brandAPI(t, true)

	rec := brandReq(t, e, http.MethodPut,
		"/api/v1/events/"+uuid.New().String()+"/brand/banner", `{}`)

	assert.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Empty(t, assets.replacedFor)
}
