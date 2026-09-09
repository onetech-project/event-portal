package auth

import (
	"crypto/rand"
	"fmt"
	"math/big"
	"strings"
	"unicode"
)

/*
A tenant's code is GENERATED from its name, never typed (spec 027 FR-183).

─────────────────────────────────────────────────────────────────────────────
A RANDOM SUFFIX, NOT A PER-EVENT SEQUENCE.

`Tenant -01` in the design suggests counting, and counting was weighed and
rejected twice. A sequence needs a column, a backfill for every tenant that
already exists, a locked read so two admins creating at the same moment cannot
both take `03`, and an answer to what a deleted tenant does to the numbering —
a lot of machinery for a label.

A random suffix needs none of it. `UNIQUE (event_id, code)` already exists, so a
collision is REFUSED by the database rather than silently accepted, and the
caller regenerates. That constraint is what makes retrying safe rather than
hopeful: two admins creating simultaneously cannot produce the same code even if
their random draws collide, because only one insert survives.
─────────────────────────────────────────────────────────────────────────────

Codes typed by hand before this existed are NOT rewritten. A code identifies a
merchant, and changing one under an organiser already using it is worse than a
list that shows both forms for a while.
*/

// codeSuffixCeiling bounds the random part at four digits.
//
// Wide enough that a collision is rare at the scale one event's tenant list
// reaches, small enough that the code stays short enough to say out loud. It is
// NOT a uniqueness guarantee — the database is — so it is chosen for legibility.
const codeSuffixCeiling = 10000

// organisationCodeAttempts bounds the retry loop.
//
// Not "retry until it works": a caller that loops forever on a constraint it has
// misdiagnosed hangs a request instead of failing it. Three draws from ten
// thousand collide only if something is wrong with the assumption, and then the
// honest outcome is an error.
const organisationCodeAttempts = 3

// generateOrganisationCode builds a code from a display name and a random number.
//
// The name half is slugged so the result is recognisable — `VapeMaster MY`
// becomes `vapemaster-my-4821` — and a name that slugs to nothing (punctuation
// only, or a script with no ASCII) falls back to `fallback` rather than
// producing a code that is only a number.
//
// `fallback` is a parameter rather than the constant it used to be because
// booths generate codes on the same terms as tenants now (FR-188), and a booth
// whose name slugs to nothing must not be handed a code reading `tenant-0417`.
// It is the ONLY thing that differs between the two, which is why this is one
// function and not two.
func generateOrganisationCode(name, fallback string) (string, error) {
	slug := slugify(name)
	if slug == "" {
		slug = fallback
	}

	n, err := rand.Int(rand.Reader, big.NewInt(codeSuffixCeiling))
	if err != nil {
		// crypto/rand failing is not a condition to paper over with the clock:
		// a predictable code is not a security boundary here, but a silent
		// downgrade to a weaker source is how one stops being noticed.
		return "", fmt.Errorf("generate organisation code: %w", err)
	}
	return fmt.Sprintf("%s-%04d", slug, n.Int64()), nil
}

// slugify reduces a display name to lower-case ASCII words joined by hyphens.
//
// Everything outside [a-z0-9] becomes a separator, runs collapse, and the result
// is trimmed to fit `tenants.code` and `booths.code` (both VARCHAR(50)) with
// room for the suffix. The
// truncation is on the SLUG rather than the finished code, so the random half is
// never the part that gets cut.
func slugify(name string) string {
	const maxSlug = 40 // 50 minus "-NNNN" and headroom

	var b strings.Builder
	lastWasSeparator := true // leading separators are dropped
	for _, r := range strings.ToLower(strings.TrimSpace(name)) {
		switch {
		case unicode.IsLetter(r) && r < unicode.MaxASCII, unicode.IsDigit(r) && r < unicode.MaxASCII:
			b.WriteRune(r)
			lastWasSeparator = false
		case !lastWasSeparator:
			b.WriteRune('-')
			lastWasSeparator = true
		}
		if b.Len() >= maxSlug {
			break
		}
	}
	return strings.Trim(b.String(), "-")
}
