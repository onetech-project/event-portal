package httpx_test

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/money"
)

type decodeProbe struct {
	Name   string           `json:"name"`
	Value  money.Money      `json:"value"`
	Award  *decimal.Decimal `json:"award"`
	Limit  *int32           `json:"limit"`
	Ignore string           `json:"-"`
}

// bind runs BindBody through echo, so the test covers the wrapping a handler
// actually receives rather than a bare json error.
func bind(t *testing.T, body string) (*apperr.Error, decodeProbe) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
	req.Header.Set(echo.HeaderContentType, echo.MIMEApplicationJSON)
	c := echo.New().NewContext(req, httptest.NewRecorder())

	var probe decodeProbe
	err := httpx.BindBody(c, &probe, "Invalid request body.")
	if err == nil {
		return nil, probe
	}
	var appErr *apperr.Error
	require.True(t, errors.As(err, &appErr), "BindBody must answer with an apperr refusal")
	return appErr, probe
}

func TestAMoneyValueWrittenWithACommaIsNamedByItsField(t *testing.T) {
	refusal, _ := bind(t, `{"name":"Service","value":"1,5"}`)

	require.NotNil(t, refusal)
	assert.Equal(t, apperr.CodeValidation, refusal.Code)
	assert.Equal(t, map[string]string{"value": "Enter a number, like 1.5."}, refusal.Data)
}

// A blank points box sends "", which a decimal cannot decode.
func TestAnEmptyDecimalIsNamedByItsField(t *testing.T) {
	refusal, _ := bind(t, `{"name":"Zone","award":""}`)

	require.NotNil(t, refusal)
	assert.Equal(t, map[string]string{"award": "Enter a number, like 1.5."}, refusal.Data)
}

func TestADecimalInAWholeNumberFieldIsNamedByItsField(t *testing.T) {
	refusal, _ := bind(t, `{"limit":2.5}`)

	require.NotNil(t, refusal)
	assert.Equal(t, map[string]string{"limit": "Enter a whole number."}, refusal.Data)
}

// No single value to name: the handler's own sentence stands.
func TestABodyThatIsNotJSONKeepsTheHandlersMessage(t *testing.T) {
	refusal, _ := bind(t, `{not json`)

	require.NotNil(t, refusal)
	assert.Equal(t, "Invalid request body.", refusal.Message)
	assert.Nil(t, refusal.Data)
}

func TestAStringFieldGivenANumberIsNotCalledANumberProblem(t *testing.T) {
	refusal, _ := bind(t, `{"name":12}`)

	require.NotNil(t, refusal)
	assert.Equal(t, "Invalid request body.", refusal.Message)
	assert.Nil(t, refusal.Data)
}

func TestAGoodBodyStillBinds(t *testing.T) {
	refusal, probe := bind(t, `{"name":"Service","value":"1.50","limit":3}`)

	require.Nil(t, refusal)
	assert.Equal(t, "Service", probe.Name)
	assert.Equal(t, "1.50", probe.Value.String())
	require.NotNil(t, probe.Limit)
	assert.Equal(t, int32(3), *probe.Limit)
}
