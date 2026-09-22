package apperr_test

import (
	"go/ast"
	"go/parser"
	"go/token"
	"sort"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Every declared error code appears in the numeric registry (spec 026 FR-019a).
//
// Numeric's fallback is status*1000, which stays inside the numbering scheme and
// is therefore easy to miss: a code declared but never registered renders
// 400000 or 409000, a number no client knows, and the frontend shows its
// generic line in place of a sentence written for the reader. That happened to
// SLUG_NOT_UNIQUE, EVENT_HAS_ORDERS, ORDER_NOT_PAID and
// PACKAGE_COMPOSITION_LOCKED, and to three codes before them that the comments
// in apperr.go record.
//
// THIS READS THE SOURCE rather than a list of codes. Two hand-kept lists
// already live in apperr_test.go and both had drifted — which is the failure
// this test exists to prevent, so it cannot be built the same way. A new
// constant is covered the moment it is declared.
//
// It is structural, not a value check: CodeInternal is registered explicitly at
// 500000, the same number the fallback would give, and TERMS_MISSING's number
// depends on the status. Both are entries, so both pass; a test comparing
// Numeric's output against status*1000 could not tell either from a
// fall-through.
//
// It walks `numericGroups`, which is where the registry lives since it stopped
// being a switch. The shape it looks for is the map's — a number, then the
// codes rendering as it — so it reads the VALUES of every entry. Reading case
// clauses, as it did before, now finds nothing; the `require.NotEmpty` below is
// what says so out loud rather than passing an empty comparison.
//
// What it cannot see: a code passed as a string literal at a raise site rather
// than declared here. Two exist — "DATABASE_UNAVAILABLE" and
// "CACHE_UNAVAILABLE" in cmd/api/ops.go — on operational endpoints no reader
// sees, pinned at 503000 by ops_test.go.
func TestEveryDeclaredCodeIsRegistered(t *testing.T) {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, "apperr.go", nil, 0)
	require.NoError(t, err)

	declared := map[string]bool{}
	registered := map[string]bool{}

	for _, decl := range file.Decls {
		d, ok := decl.(*ast.GenDecl)
		if !ok {
			continue
		}
		for _, spec := range d.Specs {
			vs, ok := spec.(*ast.ValueSpec)
			if !ok {
				continue
			}
			for _, name := range vs.Names {
				if d.Tok == token.CONST && strings.HasPrefix(name.Name, "Code") {
					declared[name.Name] = true
				}
			}
			if d.Tok != token.VAR {
				continue
			}
			for i, name := range vs.Names {
				if name.Name != "numericGroups" || i >= len(vs.Values) {
					continue
				}
				// Every identifier inside the composite literal's VALUES: each
				// entry is `number: {CodeA, CodeB}`, so the codes are the
				// elements of the per-number slice.
				ast.Inspect(vs.Values[i], func(n ast.Node) bool {
					if ident, ok := n.(*ast.Ident); ok &&
						strings.HasPrefix(ident.Name, "Code") {
						registered[ident.Name] = true
					}
					return true
				})
			}
		}
	}

	require.NotEmpty(t, declared, "no Code* constants found; is the file still apperr.go?")
	require.NotEmpty(t, registered,
		"no codes found in numericGroups; has the registry moved or been renamed?")

	var missing []string
	for name := range declared {
		if !registered[name] {
			missing = append(missing, name)
		}
	}
	sort.Strings(missing)

	assert.Empty(t, missing,
		"declared error codes absent from numericGroups render status*1000, which no client "+
			"treats as speakable; register each one")
}

// A code may be registered under exactly one number.
//
// This is what the number-keyed registry buys, and it is enforced at package
// initialisation rather than here — `numericByCode` panics on a duplicate, so a
// contradiction cannot reach a running server. The test states the guarantee so
// the panic reads as a decision rather than an accident, and fails loudly if
// anyone replaces the build with one that quietly keeps the last write.
// It reads the source rather than calling into the package, for the same reason
// the test above does: the registry is data, and a test that imported it would
// need a test-only export carved into production code to see it.
func TestNoCodeIsRegisteredUnderTwoNumbers(t *testing.T) {
	fset := token.NewFileSet()
	file, err := parser.ParseFile(fset, "apperr.go", nil, 0)
	require.NoError(t, err)

	seen := map[string]string{}
	entries := 0

	ast.Inspect(file, func(n ast.Node) bool {
		vs, ok := n.(*ast.ValueSpec)
		if !ok {
			return true
		}
		for i, name := range vs.Names {
			if name.Name != "numericGroups" || i >= len(vs.Values) {
				continue
			}
			lit, ok := vs.Values[i].(*ast.CompositeLit)
			if !ok {
				continue
			}
			for _, elt := range lit.Elts {
				kv, ok := elt.(*ast.KeyValueExpr)
				if !ok {
					continue
				}
				number, ok := kv.Key.(*ast.BasicLit)
				if !ok {
					continue
				}
				entries++
				ast.Inspect(kv.Value, func(n ast.Node) bool {
					ident, ok := n.(*ast.Ident)
					if !ok || !strings.HasPrefix(ident.Name, "Code") {
						return true
					}
					if first, duplicate := seen[ident.Name]; duplicate {
						t.Errorf("code %s is registered under both %s and %s",
							ident.Name, first, number.Value)
					}
					seen[ident.Name] = number.Value
					return true
				})
			}
		}
		return true
	})

	require.NotZero(t, entries, "numericGroups has no entries; has the registry moved?")
	assert.NotEmpty(t, seen)
}
