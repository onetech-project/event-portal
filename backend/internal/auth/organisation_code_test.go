package auth

import (
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

/*
The generated organisation code (spec 027 FR-183 for tenants, FR-188 for booths).

These are in-package because `generateOrganisationCode` and `slugify` are
unexported: the code's SHAPE is what the requirement names, and asserting it
through a database round trip would test the constraint rather than the
generator.
*/

var codeShape = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*-\d{4}$`)

func TestAGeneratedCodeIsTheNameSluggedPlusFourDigits(t *testing.T) {
	code, err := generateOrganisationCode("VapeMaster MY", "tenant")
	require.NoError(t, err)

	assert.True(t, strings.HasPrefix(code, "vapemaster-my-"),
		"the code does not carry the name, so it is not recognisable: %q", code)
	assert.Regexp(t, codeShape, code)
}

func TestTwoCodesForOneNameDiffer(t *testing.T) {
	// The whole point of the random half. Equal codes would mean the second
	// insert is refused by the UNIQUE constraint and the retry loop is doing the
	// work the suffix was supposed to do.
	seen := map[string]bool{}
	for range 20 {
		code, err := generateOrganisationCode("Kopi Kita", "tenant")
		require.NoError(t, err)
		seen[code] = true
	}
	assert.Greater(t, len(seen), 1, "20 draws produced one code; the suffix is not random")
}

func TestACodeFitsTheColumn(t *testing.T) {
	// `tenants.code` is VARCHAR(50). A name longer than that must not produce a
	// code the insert refuses — and the SUFFIX must survive the truncation,
	// because it is the half that makes the code unique.
	long := strings.Repeat("Extremely Long Merchant Name ", 10)

	code, err := generateOrganisationCode(long, "tenant")
	require.NoError(t, err)

	assert.LessOrEqual(t, len(code), 50, "the code will not fit tenants.code: %q", code)
	assert.Regexp(t, `-\d{4}$`, code, "truncation ate the random suffix: %q", code)
}

func TestANameWithNoUsableCharactersStillGetsACode(t *testing.T) {
	// Punctuation only, or a script with no ASCII. Falling through to a code that
	// is JUST a number would be unreadable and would collide with nothing
	// meaningful; a stable prefix keeps it recognisable as a tenant.
	for _, name := range []string{"!!!", "   ", "日本語"} {
		code, err := generateOrganisationCode(name, "tenant")
		require.NoError(t, err)
		assert.True(t, strings.HasPrefix(code, "tenant-"),
			"%q produced %q, which names nothing", name, code)
		assert.Regexp(t, codeShape, code)
	}
}

func TestTheFallbackPrefixIsTheCallersAndNotAConstant(t *testing.T) {
	// The one thing that differs between a tenant and a booth (FR-188). A booth
	// whose name slugs to nothing must not be handed a code reading `tenant-…`,
	// which is exactly what a hard-coded fallback produced before booths
	// generated their codes at all.
	code, err := generateOrganisationCode("!!!", "booth")
	require.NoError(t, err)

	assert.True(t, strings.HasPrefix(code, "booth-"),
		"a booth was given %q, which names the wrong kind of organisation", code)
	assert.Regexp(t, codeShape, code)
}

func TestSlugifyCollapsesSeparatorsAndDropsEdges(t *testing.T) {
	for name, want := range map[string]string{
		"VapeMaster MY":       "vapemaster-my",
		"  Kopi   Kita  ":     "kopi-kita",
		"Warung 24/7":         "warung-24-7",
		"--Leading-Trailing-": "leading-trailing",
		"A":                   "a",
	} {
		assert.Equal(t, want, slugify(name), "slugify(%q)", name)
	}
}
