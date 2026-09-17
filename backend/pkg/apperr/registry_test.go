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

// Every declared error code has a case in Numeric (spec 026 FR-019a).
//
// Numeric's default is status*1000, which stays inside the numbering scheme and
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
// 500000, the same number the default would give, and TERMS_MISSING's number
// depends on the status. Both are cases, so both pass; a test comparing
// Numeric's output against status*1000 could not tell either from a
// fall-through.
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
		switch d := decl.(type) {
		case *ast.GenDecl:
			if d.Tok != token.CONST {
				continue
			}
			for _, spec := range d.Specs {
				for _, name := range spec.(*ast.ValueSpec).Names {
					if strings.HasPrefix(name.Name, "Code") {
						declared[name.Name] = true
					}
				}
			}
		case *ast.FuncDecl:
			if d.Name.Name != "Numeric" || d.Body == nil {
				continue
			}
			ast.Inspect(d.Body, func(n ast.Node) bool {
				clause, ok := n.(*ast.CaseClause)
				if !ok {
					return true
				}
				for _, expr := range clause.List {
					if ident, ok := expr.(*ast.Ident); ok {
						registered[ident.Name] = true
					}
				}
				return true
			})
		}
	}

	require.NotEmpty(t, declared, "no Code* constants found; is the file still apperr.go?")
	require.NotEmpty(t, registered, "no cases found in Numeric; has it moved?")

	var missing []string
	for name := range declared {
		if !registered[name] {
			missing = append(missing, name)
		}
	}
	sort.Strings(missing)

	assert.Empty(t, missing,
		"declared error codes with no case in Numeric render status*1000, which no client "+
			"treats as speakable; register each one")
}
