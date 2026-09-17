package httpx

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strings"

	"github.com/labstack/echo/v4"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/money"
)

// BindBody binds a request body like c.Bind, and when the body failed because
// of ONE field's value, refuses naming that field (spec 026 FR-019b).
//
// A bind failure used to become one fixed sentence however ordinary its cause:
// an operator typing 1,5 as a percentage, or leaving a points box empty, was
// told "Invalid request body." and left to guess which box to change. When one
// field's value is the cause, this answers a validation field map instead, so
// the form places the refusal on that input.
//
// Anything else — a body that is not JSON at all, a field whose type is not a
// number — is refused with `message`, as the handler did before.
//
// The body is read once and kept, because the decoder cannot say which field an
// error came from when that field decodes itself (money.Money, decimal.Decimal):
// encoding/json attaches the field name only to its own type errors. Finding the
// field means decoding the fields one at a time, which needs the bytes.
func BindBody(c echo.Context, target any, message string) error {
	body, err := io.ReadAll(c.Request().Body)
	if err != nil {
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation, message)
	}
	c.Request().Body = io.NopCloser(bytes.NewReader(body))

	if err := c.Bind(target); err != nil {
		if refusal := FieldDecodeRefusal(body, target, err); refusal != nil {
			return refusal
		}
		return apperr.Wrap(err, http.StatusBadRequest, apperr.CodeValidation, message)
	}
	return nil
}

// FieldDecodeRefusal names the field whose value made `body` fail to decode
// into `target`, or returns nil when no single numeric field is the cause.
//
// Exported for a handler that decodes its body itself rather than through
// BindBody — bindBooth reads a raw map first, to tell an explicit null from an
// absent key.
func FieldDecodeRefusal(body []byte, target any, decodeErr error) *apperr.Error {
	// The decoder's own type errors carry the field; use it when present.
	var typeErr *json.UnmarshalTypeError
	if errors.As(decodeErr, &typeErr) && typeErr.Field != "" && typeErr.Type != nil {
		if sentence := sentenceFor(typeErr.Type); sentence != "" {
			return fieldRefusal(typeErr.Field, sentence)
		}
	}

	// Otherwise decode each field alone, and name the first that fails.
	var raw map[string]json.RawMessage
	if json.Unmarshal(body, &raw) != nil {
		return nil
	}
	structType := reflect.TypeOf(target)
	for structType != nil && structType.Kind() == reflect.Pointer {
		structType = structType.Elem()
	}
	if structType == nil || structType.Kind() != reflect.Struct {
		return nil
	}
	for i := range structType.NumField() {
		field := structType.Field(i)
		name := strings.Split(field.Tag.Get("json"), ",")[0]
		value, present := raw[name]
		if name == "" || name == "-" || !present {
			continue
		}
		if json.Unmarshal(value, reflect.New(field.Type).Interface()) == nil {
			continue
		}
		if sentence := sentenceFor(field.Type); sentence != "" {
			return fieldRefusal(name, sentence)
		}
	}
	return nil
}

func fieldRefusal(field, sentence string) *apperr.Error {
	return apperr.BadRequest(apperr.CodeValidation, "Some fields are missing or invalid.").
		WithData(map[string]string{field: sentence})
}

var (
	moneyType   = reflect.TypeOf(money.Money{})
	decimalType = reflect.TypeOf(decimal.Decimal{})
)

// sentenceFor says what a numeric field wants, or "" for a field that is not
// a number — its failure is not this helper's to word.
func sentenceFor(t reflect.Type) string {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	if t == moneyType || t == decimalType {
		return "Enter a number, like 1.5."
	}
	switch t.Kind() {
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		return "Enter a whole number."
	case reflect.Float32, reflect.Float64:
		return "Enter a number, like 1.5."
	default:
		return ""
	}
}
