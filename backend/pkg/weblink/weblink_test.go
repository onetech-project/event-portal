package weblink_test

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/weblink"
)

// THE link rule, consolidated 2026-09-16.
//
// It lived in three places — an event's social link, a visitor's story link and
// the gateway's base URL — agreeing by accident rather than by construction.
// These assertions belong to all three at once, which is the point of there
// being one function: a scheme admitted here cannot be admitted on one surface
// and refused on another.

func TestAnAddressThisApplicationAcceptsIsParsed(t *testing.T) {
	for _, raw := range []string{
		"https://instagram.com/stories/manjo.expo/324",
		"http://instagram.com/stories/manjo.expo/324",
		"https://wa.me/6285894311174",
		"  https://example.com/a  ",
		"https://example.com",
		"HTTPS://EXAMPLE.COM/a",
	} {
		parsed, err := weblink.Parse(raw)
		require.NoError(t, err, raw)
		assert.NotEmpty(t, parsed.Hostname(), raw)
	}
}

func TestSomethingThatIsNotAnAddressIsRefused(t *testing.T) {
	// `url.Parse` alone is far too permissive to be a check: it reads "not a
	// url" happily as a relative path, which is why the host is asserted.
	for _, raw := range []string{"", "   ", "not a url", "instagram.com/stories/a", "https://"} {
		_, err := weblink.Parse(raw)
		require.Error(t, err, raw)
	}
}

func TestASchemeAReaderMustNotBeSentToIsRefused(t *testing.T) {
	/*
		THE SECURITY HALF, and the reason the scheme list is a list rather than
		"anything the parser accepts". Every one of these is a well-formed URL.
		A stored `javascript:` value reaching an href on a guest page is exactly
		what the frontend's guard exists for (spec 024 FR-020), and this is the
		same rule on the way IN.
	*/
	for _, raw := range []string{
		"javascript:alert(1)",
		"file:///etc/passwd",
		"data:text/html,<script>alert(1)</script>",
		"mailto:someone@example.com",
		"ftp://example.com/a",
	} {
		_, err := weblink.Parse(raw)
		assert.ErrorIs(t, err, weblink.ErrScheme, raw)
	}
}

func TestTheSentinelSaysWHICHRuleFailed(t *testing.T) {
	// Callers word their own refusals — an admin's form, a visitor's field and
	// a boot log need three different sentences — so which rule failed has to
	// survive the call.
	_, scheme := weblink.Parse("ftp://example.com")
	assert.True(t, errors.Is(scheme, weblink.ErrScheme))

	_, host := weblink.Parse("https://")
	assert.True(t, errors.Is(host, weblink.ErrNoHost))
}

func TestHostIsLowercasedWithoutItsWWW(t *testing.T) {
	// Each caller trimming its own is how two of them come to disagree about
	// whether `WWW.Instagram.com` matches.
	host, err := weblink.Host("https://WWW.Instagram.com/manjo")
	require.NoError(t, err)
	assert.Equal(t, "instagram.com", host)

	// A subdomain that is NOT www is a different host, and folding it would
	// stop a warning telling an operator where their link points.
	sub, err := weblink.Host("https://l.instagram.com/?u=a")
	require.NoError(t, err)
	assert.Equal(t, "l.instagram.com", sub)
}
