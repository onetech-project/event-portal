package order_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/apperr"
)

// The fee master CRUD (clarified 2026-08-05): what booking applies to the
// subtotal on every NEW order.
//
// The rule these keep honest is that the master is not history. An order freezes
// its fee lines at booking time, so editing or deleting a master row must change
// what the next booking charges and leave every existing order's total exactly
// where it was. A fee table that retroactively rewrote paid orders would make
// every receipt already sent to a guest wrong.

// feeJSON renders a fee create/update body.
func feeJSON(name, feeType, value string, position int, active bool) string {
	body, _ := json.Marshal(map[string]any{
		"name": name, "fee_type": feeType, "value": value,
		"position": position, "is_active": active,
	})
	return string(body)
}

// doFee issues a request against the admin fee surface.
func doFee(t *testing.T, e *echo.Echo, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body == "" {
		req = httptest.NewRequest(method, path, nil)
	} else {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	}
	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, req)
	return rec
}

func decodeFee(t *testing.T, rec *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var body map[string]any
	require.NoError(t, json.Unmarshal(testsupport.UnwrapData(t, rec.Body.Bytes()), &body))
	return body
}

func feeCode(t *testing.T, rec *httptest.ResponseRecorder) int {
	t.Helper()
	var body apperr.Body
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	return body.Code
}

func TestFeeCRUDRoundTrips(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("Service fee", "PERCENT", "5.00", 1, true))
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	created := decodeFee(t, rec)
	id := created["id"].(string)
	assert.Equal(t, "Service fee", created["name"])
	assert.Equal(t, "PERCENT", created["fee_type"])
	assert.Equal(t, "5.00", created["value"])

	rec = doFee(t, e, http.MethodGet, "/api/v1/super-admin/fees", "")
	require.Equal(t, http.StatusOK, rec.Code)
	_, page := getPage(t, e, "/api/v1/super-admin/fees")
	require.Len(t, page.Items, 1)
	assert.Equal(t, "Service fee", page.Items[0]["name"])

	rec = doFee(t, e, http.MethodPut, "/api/v1/super-admin/fees/"+id,
		feeJSON("Service fee", "FIXED", "2500.00", 2, false))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	updated := decodeFee(t, rec)
	assert.Equal(t, "FIXED", updated["fee_type"])
	assert.Equal(t, "2500.00", updated["value"])
	assert.EqualValues(t, 2, updated["position"])
	assert.Equal(t, false, updated["is_active"])
	assert.Equal(t, id, updated["id"], "an update keeps the row's identity")

	rec = doFee(t, e, http.MethodDelete, "/api/v1/super-admin/fees/"+id, "")
	require.Equal(t, http.StatusOK, rec.Code)

	_, page = getPage(t, e, "/api/v1/super-admin/fees")
	assert.Empty(t, page.Items)
}

// Every field rule is enforced, and the refusal carries the field map the admin
// form renders beside each input — a bare message would leave the form unable to
// say which field is wrong.
func TestFeeCreateRejectsInvalidBodies(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	cases := []struct {
		name  string
		body  string
		field string
	}{
		{"blank name", feeJSON("", "PERCENT", "5.00", 1, true), "name"},
		{"whitespace name", feeJSON("   ", "PERCENT", "5.00", 1, true), "name"},
		{"unknown fee type", feeJSON("Service", "FLAT", "5.00", 1, true), "fee_type"},
		{"empty fee type", feeJSON("Service", "", "5.00", 1, true), "fee_type"},
		{"negative value", feeJSON("Service", "PERCENT", "-1.00", 1, true), "value"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees", tc.body)

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), feeCode(t, rec))
			assert.Contains(t, rec.Body.String(), tc.field,
				"the refusal names the offending field so the form can point at it")
		})
	}
}

// The same rules apply on update. A body that could not be created must not
// become reachable by editing an existing row into it.
func TestFeeUpdateRejectsInvalidBodies(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("Service fee", "PERCENT", "5.00", 1, true))
	require.Equal(t, http.StatusCreated, rec.Code)
	id := decodeFee(t, rec)["id"].(string)

	for _, tc := range []struct{ name, body string }{
		{"blank name", feeJSON("", "PERCENT", "5.00", 1, true)},
		{"unknown fee type", feeJSON("Service fee", "FLAT", "5.00", 1, true)},
		{"negative value", feeJSON("Service fee", "PERCENT", "-0.01", 1, true)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := doFee(t, e, http.MethodPut, "/api/v1/super-admin/fees/"+id, tc.body)

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), feeCode(t, rec))
		})
	}

	// And the row is unchanged: the refusals rejected rather than half-applied.
	_, page := getPage(t, e, "/api/v1/super-admin/fees")
	require.Len(t, page.Items, 1)
	assert.Equal(t, "PERCENT", page.Items[0]["fee_type"])
	assert.Equal(t, "5.00", page.Items[0]["value"])
}

// A fee's name is unique. The duplicate is a 409, not a 400: the body is
// well-formed, the conflict is with state the caller cannot see from it.
func TestFeeNameMustBeUnique(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("Service fee", "PERCENT", "5.00", 1, true))
	require.Equal(t, http.StatusCreated, rec.Code)

	rec = doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("Service fee", "FIXED", "1000.00", 2, true))
	assert.Equal(t, http.StatusConflict, rec.Code)

	// Renaming a second fee onto the first's name conflicts the same way.
	rec = doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("Payment fee", "FIXED", "1000.00", 2, true))
	require.Equal(t, http.StatusCreated, rec.Code)
	second := decodeFee(t, rec)["id"].(string)

	rec = doFee(t, e, http.MethodPut, "/api/v1/super-admin/fees/"+second,
		feeJSON("Service fee", "FIXED", "1000.00", 2, true))
	assert.Equal(t, http.StatusConflict, rec.Code)
}

// A fee name is stored trimmed, so " Service fee " and "Service fee" are the
// same row rather than two that render identically in the admin list.
func TestFeeNameIsStoredTrimmed(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("  Service fee  ", "PERCENT", "5.00", 1, true))

	require.Equal(t, http.StatusCreated, rec.Code)
	assert.Equal(t, "Service fee", decodeFee(t, rec)["name"])

	rec = doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("Service fee", "PERCENT", "5.00", 2, true))
	assert.Equal(t, http.StatusConflict, rec.Code,
		"the trimmed name collides with the one already stored")
}

// Updating or deleting a fee that does not exist is a 404 rather than a silent
// success — the repository reports rows-affected precisely so this is knowable.
func TestFeeWritesAnswer404ForAnUnknownFee(t *testing.T) {
	e, _ := newAdminOrderAPI(t)
	missing := uuid.New().String()

	rec := doFee(t, e, http.MethodPut, "/api/v1/super-admin/fees/"+missing,
		feeJSON("Service fee", "PERCENT", "5.00", 1, true))
	assert.Equal(t, http.StatusNotFound, rec.Code)

	rec = doFee(t, e, http.MethodDelete, "/api/v1/super-admin/fees/"+missing, "")
	assert.Equal(t, http.StatusNotFound, rec.Code)
}

// The :id routes parse their parameter; a non-UUID is a 400 before any lookup.
func TestFeeIDRoutesRejectANonUUID(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	for _, tc := range []struct{ method, body string }{
		{http.MethodPut, feeJSON("Service fee", "PERCENT", "5.00", 1, true)},
		{http.MethodDelete, ""},
	} {
		t.Run(tc.method, func(t *testing.T) {
			rec := doFee(t, e, tc.method, "/api/v1/super-admin/fees/not-a-uuid", tc.body)

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), feeCode(t, rec))
		})
	}
}

// Unparseable JSON is a 400 from the bind, on both write routes.
func TestFeeWritesRejectMalformedJSON(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
		feeJSON("Service fee", "PERCENT", "5.00", 1, true))
	require.Equal(t, http.StatusCreated, rec.Code)
	id := decodeFee(t, rec)["id"].(string)

	for _, tc := range []struct{ method, path string }{
		{http.MethodPost, "/api/v1/super-admin/fees"},
		{http.MethodPut, "/api/v1/super-admin/fees/" + id},
	} {
		t.Run(tc.method, func(t *testing.T) {
			rec := doFee(t, e, tc.method, tc.path, `{"name":`)

			require.Equal(t, http.StatusBadRequest, rec.Code)
			assert.Equal(t, apperr.Numeric(rec.Code, apperr.CodeValidation), feeCode(t, rec))
		})
	}
}

// The fee list is paged like every other admin read, and an empty master
// answers with a well-formed empty page rather than a null items array.
func TestFeeListIsPagedAndEmptyPagesAreWellFormed(t *testing.T) {
	e, _ := newAdminOrderAPI(t)

	_, page := getPage(t, e, "/api/v1/super-admin/fees")
	assert.Empty(t, page.Items)
	assert.EqualValues(t, 0, page.Total)
	assert.NotNil(t, page.Items, "an empty page carries [], never null")

	for _, name := range []string{"Fee A", "Fee B", "Fee C", "Fee D", "Fee E"} {
		rec := doFee(t, e, http.MethodPost, "/api/v1/super-admin/fees",
			feeJSON(name, "FIXED", "1000.00", 1, true))
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	}

	_, page = getPage(t, e, "/api/v1/super-admin/fees?page=1&limit=2")
	assert.Len(t, page.Items, 2)
	assert.EqualValues(t, 5, page.Total)
	assert.Equal(t, 3, page.TotalPages)

	// A page beyond the end is clamped rather than refused: it names a position
	// that drifted, not something that does not exist (spec 021 research R8).
	_, page = getPage(t, e, "/api/v1/super-admin/fees?page=99&limit=2")
	assert.Equal(t, 3, page.Page)
	assert.Len(t, page.Items, 1)
}

// The master is not history. Editing and deleting fee rows must leave an
// order's frozen fee lines and total exactly where booking put them — a receipt
// already sent to a guest cannot become wrong because an admin repriced a fee.
func TestFeeEditsDoNotRewriteExistingOrders(t *testing.T) {
	e, f := newAdminOrderAPI(t)

	testsupport.SeedFee(t, f.pool, "Service fee", "PERCENT", "5.00", 1)
	ord := testsupport.SeedOrder(t, f.pool, "ORD-FEEFREEZE", "PAID")
	testsupport.SeedOrderItem(t, f.pool, ord.ID, f.reg.ID, 2)

	before := orderTotalOf(t, f, ord.ID)

	_, page := getPage(t, e, "/api/v1/super-admin/fees")
	require.Len(t, page.Items, 1)
	id := page.Items[0]["id"].(string)

	rec := doFee(t, e, http.MethodPut, "/api/v1/super-admin/fees/"+id,
		feeJSON("Service fee", "PERCENT", "50.00", 1, true))
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, before, orderTotalOf(t, f, ord.ID),
		"repricing the master must not touch an order booked under the old rate")

	rec = doFee(t, e, http.MethodDelete, "/api/v1/super-admin/fees/"+id, "")
	require.Equal(t, http.StatusOK, rec.Code)
	assert.Equal(t, before, orderTotalOf(t, f, ord.ID),
		"deleting the master must not touch an order that already charged it")
}

// orderTotalOf reads an order's stored total straight from the table — the
// figure a receipt was rendered from.
func orderTotalOf(t *testing.T, f adminOrderFixture, orderID uuid.UUID) string {
	t.Helper()
	var total string
	require.NoError(t, f.pool.QueryRow(t.Context(),
		`SELECT total_amount::text FROM orders WHERE id = $1`, orderID).Scan(&total))
	return total
}
