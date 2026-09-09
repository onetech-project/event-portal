package event_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// The edit and remove half of the CMS content surface (spec 008 US4). The create
// and list halves are covered in content_test.go; what is exercised here is what
// happens after a block exists — updating it, deleting it, and every way those
// two can be asked to act on something that is not there.
//
// The three block types are deliberately tested as a table rather than one
// function each. They share their routing, id parsing and not-found shape, so a
// rule that holds for activities but was forgotten for guidelines is exactly the
// defect a per-type test would let through.

// contentBlock describes one CMS block type's route and bodies, so the shared
// rules below can be asserted against all three.
type contentBlock struct {
	// segment is the path segment under /admin/events/:id/.
	segment string
	// create is a valid POST body.
	create string
	// update is a valid PUT body that changes a readable field.
	update string
	// field/updated name the field the update changes and its new value, so the
	// assertion can confirm the write actually landed.
	field   string
	updated string
	// invalid is a body that fails validation without touching the database.
	invalid string
}

func contentBlocks() []contentBlock {
	return []contentBlock{
		{
			segment: "activities",
			create:  `{"title":"Doors open","description":"Gates at 18:00","icon":"door-open","position":1}`,
			update:  `{"title":"Doors open (early)","description":"Gates at 17:00","icon":"door-open","position":2}`,
			field:   "title", updated: "Doors open (early)",
			invalid: `{"title":"","description":"Gates at 18:00","position":1}`,
		},
		{
			segment: "guest-stars",
			create:  `{"name":"DJ Nova","position":1}`,
			update:  `{"name":"DJ Nova & Friends","position":3}`,
			field:   "name", updated: "DJ Nova & Friends",
			invalid: `{"name":"","position":1}`,
		},
		{
			segment: "guidelines",
			create:  `{"description":"No smoking inside.","icon":"cigarette-off","position":1}`,
			update:  `{"description":"No smoking anywhere on site.","icon":"cigarette-off","position":4}`,
			field:   "description", updated: "No smoking anywhere on site.",
			invalid: `{"description":"","position":1}`,
		},
	}
}

// blockPath is the collection route for one block type on one event.
func blockPath(eventID uuid.UUID, segment string) string {
	return fmt.Sprintf("/api/v1/super-admin/events/%s/%s", eventID, segment)
}

// createBlock posts a block and returns its id.
func createBlock(t *testing.T, e *echo.Echo, eventID uuid.UUID, b contentBlock) string {
	t.Helper()
	rec := doJSON(t, e, http.MethodPost, blockPath(eventID, b.segment), b.create)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	return decodeContentObject(t, rec)["id"].(string)
}

func decodeContentObject(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var body map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &body))
	return body
}

func decodeContentArray(t *testing.T, rec *httptest.ResponseRecorder) []map[string]any {
	t.Helper()
	var body []map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &body))
	return body
}

// An update writes through and is visible on the very next read. Asserted via
// the list rather than the PUT's own response, because the update routes answer
// with no body — the only evidence the write landed is the subsequent read.
func TestContentBlockUpdatePersists(t *testing.T) {
	for _, b := range contentBlocks() {
		t.Run(b.segment, func(t *testing.T) {
			e, pool := newAdminContentAPI(t)
			ev := testsupport.SeedEvent(t, pool, "cms-update-"+b.segment, "PUBLISHED")
			id := createBlock(t, e, ev.ID, b)

			rec := doJSON(t, e, http.MethodPut, blockPath(ev.ID, b.segment)+"/"+id, b.update)
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			rec = doJSON(t, e, http.MethodGet, blockPath(ev.ID, b.segment), "")
			blocks := decodeContentArray(t, rec)
			require.Len(t, blocks, 1)
			assert.Equal(t, b.updated, blocks[0][b.field])
		})
	}
}

// A delete removes the block and leaves the collection empty — not merely
// hidden from one view.
func TestContentBlockDeleteRemovesIt(t *testing.T) {
	for _, b := range contentBlocks() {
		t.Run(b.segment, func(t *testing.T) {
			e, pool := newAdminContentAPI(t)
			ev := testsupport.SeedEvent(t, pool, "cms-delete-"+b.segment, "PUBLISHED")
			id := createBlock(t, e, ev.ID, b)

			rec := doJSON(t, e, http.MethodDelete, blockPath(ev.ID, b.segment)+"/"+id, "")
			require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

			rec = doJSON(t, e, http.MethodGet, blockPath(ev.ID, b.segment), "")
			assert.Empty(t, decodeContentArray(t, rec))

			// A second delete has nothing left to remove and must say so rather
			// than reporting a success it did not perform.
			rec = doJSON(t, e, http.MethodDelete, blockPath(ev.ID, b.segment)+"/"+id, "")
			assert.Equal(t, http.StatusNotFound, rec.Code)
		})
	}
}

// Updating or deleting a block that does not exist is a 404, never a silent
// success. The repository reports rows-affected and the service turns zero into
// this refusal; without it a typo'd id would look like a completed edit.
func TestContentBlockWritesAnswer404ForAnUnknownBlock(t *testing.T) {
	for _, b := range contentBlocks() {
		t.Run(b.segment, func(t *testing.T) {
			e, pool := newAdminContentAPI(t)
			ev := testsupport.SeedEvent(t, pool, "cms-missing-"+b.segment, "PUBLISHED")
			missing := uuid.New().String()

			rec := doJSON(t, e, http.MethodPut, blockPath(ev.ID, b.segment)+"/"+missing, b.update)
			require.Equal(t, http.StatusNotFound, rec.Code)

			rec = doJSON(t, e, http.MethodDelete, blockPath(ev.ID, b.segment)+"/"+missing, "")
			require.Equal(t, http.StatusNotFound, rec.Code)
		})
	}
}

// Blocks are scoped to their event. A block id that is real, paired with an
// event that does not own it, must be refused — the (id, event_id) pair is the
// key, so a caller cannot reach another event's content by guessing one id.
func TestContentBlockWritesAreScopedToTheirEvent(t *testing.T) {
	for _, b := range contentBlocks() {
		t.Run(b.segment, func(t *testing.T) {
			e, pool := newAdminContentAPI(t)
			owner := testsupport.SeedEvent(t, pool, "cms-owner-"+b.segment, "PUBLISHED")
			other := testsupport.SeedEvent(t, pool, "cms-other-"+b.segment, "PUBLISHED")
			id := createBlock(t, e, owner.ID, b)

			rec := doJSON(t, e, http.MethodPut, blockPath(other.ID, b.segment)+"/"+id, b.update)
			assert.Equal(t, http.StatusNotFound, rec.Code,
				"another event's block is not reachable through this event")

			rec = doJSON(t, e, http.MethodDelete, blockPath(other.ID, b.segment)+"/"+id, "")
			assert.Equal(t, http.StatusNotFound, rec.Code)

			// And the block is untouched: the refusals above rejected, not deleted.
			rec = doJSON(t, e, http.MethodGet, blockPath(owner.ID, b.segment), "")
			assert.Len(t, decodeContentArray(t, rec), 1)
		})
	}
}

// Validation runs before the lookup, so an invalid body is a 400 even when the
// id is nonsense — the request is refused on its content, not on what it names.
func TestContentBlockUpdateValidatesTheBodyFirst(t *testing.T) {
	for _, b := range contentBlocks() {
		t.Run(b.segment, func(t *testing.T) {
			e, pool := newAdminContentAPI(t)
			ev := testsupport.SeedEvent(t, pool, "cms-invalid-"+b.segment, "PUBLISHED")
			id := createBlock(t, e, ev.ID, b)

			rec := doJSON(t, e, http.MethodPut, blockPath(ev.ID, b.segment)+"/"+id, b.invalid)

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
		})
	}
}

// Both ids in the path are parsed, and a malformed one is a 400 rather than a
// lookup for uuid.Nil. Checked on both positions: a handler that parsed only
// the event id would still pass a test that varied only the block id.
func TestContentBlockRoutesRejectMalformedIDs(t *testing.T) {
	e, pool := newAdminContentAPI(t)
	ev := testsupport.SeedEvent(t, pool, "cms-badids", "PUBLISHED")
	real := uuid.New().String()

	for _, b := range contentBlocks() {
		t.Run(b.segment, func(t *testing.T) {
			cases := []struct {
				name, method, path, body string
			}{
				{"bad event id on update", http.MethodPut,
					fmt.Sprintf("/api/v1/super-admin/events/not-a-uuid/%s/%s", b.segment, real), b.update},
				{"bad block id on update", http.MethodPut,
					blockPath(ev.ID, b.segment) + "/not-a-uuid", b.update},
				{"bad event id on delete", http.MethodDelete,
					fmt.Sprintf("/api/v1/super-admin/events/not-a-uuid/%s/%s", b.segment, real), ""},
				{"bad block id on delete", http.MethodDelete,
					blockPath(ev.ID, b.segment) + "/not-a-uuid", ""},
				{"bad event id on list", http.MethodGet,
					fmt.Sprintf("/api/v1/super-admin/events/not-a-uuid/%s", b.segment), ""},
				{"bad event id on create", http.MethodPost,
					fmt.Sprintf("/api/v1/super-admin/events/not-a-uuid/%s", b.segment), b.create},
			}
			for _, tc := range cases {
				t.Run(tc.name, func(t *testing.T) {
					rec := doJSON(t, e, tc.method, tc.path, tc.body)

					require.Equal(t, http.StatusBadRequest, rec.Code)
					assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
				})
			}
		})
	}
}

// An unparseable body is a 400 from the bind, before any validation or lookup.
func TestContentBlockWritesRejectMalformedJSON(t *testing.T) {
	for _, b := range contentBlocks() {
		t.Run(b.segment, func(t *testing.T) {
			e, pool := newAdminContentAPI(t)
			ev := testsupport.SeedEvent(t, pool, "cms-badjson-"+b.segment, "PUBLISHED")
			id := createBlock(t, e, ev.ID, b)

			for _, tc := range []struct{ method, path string }{
				{http.MethodPost, blockPath(ev.ID, b.segment)},
				{http.MethodPut, blockPath(ev.ID, b.segment) + "/" + id},
			} {
				t.Run(tc.method, func(t *testing.T) {
					rec := doJSON(t, e, tc.method, tc.path, `{"title":`)

					require.Equal(t, http.StatusBadRequest, rec.Code)
					assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
				})
			}
		})
	}
}

// An icon key outside the recognized catalog is refused with 400004 on update
// as it is on create. The catalog is the contract with the client's renderer:
// storing a key it cannot draw would leave a blank where an icon belongs.
func TestContentBlockUpdateRefusesAnUnknownIcon(t *testing.T) {
	// Guest stars carry no icon, so only the two block types that do apply.
	for _, b := range contentBlocks() {
		if b.segment == "guest-stars" {
			continue
		}
		t.Run(b.segment, func(t *testing.T) {
			e, pool := newAdminContentAPI(t)
			ev := testsupport.SeedEvent(t, pool, "cms-icon-"+b.segment, "PUBLISHED")
			id := createBlock(t, e, ev.ID, b)

			body := map[string]any{
				"title": "Doors open", "description": "Gates at 18:00",
				"name": "DJ Nova", "icon": "definitely-not-a-lucide-key", "position": 1,
			}
			rec := doJSON(t, e, http.MethodPut, blockPath(ev.ID, b.segment)+"/"+id,
				string(marshalBody(t, body)))

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeUnknownIcon), codeFromBody(t, rec))
		})
	}
}

// A block with no icon is valid — icon is optional, and null must be accepted
// rather than tripping the catalog check that only applies to a present key.
func TestContentBlockAcceptsANullIcon(t *testing.T) {
	for _, b := range contentBlocks() {
		if b.segment == "guest-stars" {
			continue
		}
		t.Run(b.segment, func(t *testing.T) {
			e, pool := newAdminContentAPI(t)
			ev := testsupport.SeedEvent(t, pool, "cms-nullicon-"+b.segment, "PUBLISHED")

			body := map[string]any{
				"title": "Doors open", "description": "Gates at 18:00",
				"icon": nil, "position": 1,
			}
			rec := doJSON(t, e, http.MethodPost, blockPath(ev.ID, b.segment),
				string(marshalBody(t, body)))

			require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
			assert.Nil(t, decodeContentObject(t, rec)["icon"])
		})
	}
}

// Creating a block under an event that does not exist is a 404 on every type.
// requireEvent runs before the insert precisely so this is not a foreign-key
// violation surfacing as a 500.
func TestContentBlockCreateAnswers404ForAnUnknownEvent(t *testing.T) {
	e, _ := newAdminContentAPI(t)
	missing := uuid.New()

	for _, b := range contentBlocks() {
		t.Run(b.segment, func(t *testing.T) {
			rec := doJSON(t, e, http.MethodPost, blockPath(missing, b.segment), b.create)

			assert.Equal(t, http.StatusNotFound, rec.Code)
		})
	}
}

// Terms are per-event too: reading them for an event that does not exist is a
// 404 about the event, distinct from the 404002 an event with no terms answers.
func TestAdminTermsAnswer404ForAnUnknownEvent(t *testing.T) {
	e, _ := newAdminContentAPI(t)
	path := "/api/v1/super-admin/events/" + uuid.New().String() + "/terms"

	rec := doJSON(t, e, http.MethodGet, path, "")
	assert.Equal(t, http.StatusNotFound, rec.Code)

	rec = doJSON(t, e, http.MethodPut, path, `{"content":"<p>Rules.</p>"}`)
	assert.Equal(t, http.StatusNotFound, rec.Code)
}

// An empty terms document is refused: a T&C dialog rendering nothing is worse
// than one that was never authored, because the guest is asked to agree to it.
func TestTermsUpsertRefusesEmptyContent(t *testing.T) {
	e, pool := newAdminContentAPI(t)
	ev := testsupport.SeedEvent(t, pool, "terms-empty", "PUBLISHED")

	rec := doJSON(t, e, http.MethodPut, "/api/v1/super-admin/events/"+ev.ID.String()+"/terms",
		`{"content":""}`)

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
}

// The terms routes parse the event id like every other content route.
func TestTermsRoutesRejectAMalformedEventID(t *testing.T) {
	e, _ := newAdminContentAPI(t)
	path := "/api/v1/super-admin/events/not-a-uuid/terms"

	rec := doJSON(t, e, http.MethodGet, path, "")
	require.Equal(t, http.StatusBadRequest, rec.Code)

	rec = doJSON(t, e, http.MethodPut, path, `{"content":"<p>Rules.</p>"}`)
	require.Equal(t, http.StatusBadRequest, rec.Code)
}

// A malformed terms body is a 400 from the bind rather than a 500.
func TestTermsUpsertRejectsMalformedJSON(t *testing.T) {
	e, pool := newAdminContentAPI(t)
	ev := testsupport.SeedEvent(t, pool, "terms-badjson", "PUBLISHED")

	rec := doJSON(t, e, http.MethodPut, "/api/v1/super-admin/events/"+ev.ID.String()+"/terms",
		`{"content":`)

	require.Equal(t, http.StatusBadRequest, rec.Code)
	assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), codeFromBody(t, rec))
}
