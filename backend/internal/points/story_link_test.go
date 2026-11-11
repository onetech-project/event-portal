package points

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The story link's normalisation (spec 029 FR-061, FR-062, research R15).
//
// The key is what the unique index compares, so what it IGNORES decides whether
// one story can be claimed twice — and what it KEEPS decides whether two
// different stories can be merged into one claim, refusing somebody's genuine
// submission. Both directions are wrong, which is why every case below is here.

func TestAStoryLinkNormalisesToWhatIdentifiesTheStory(t *testing.T) {
	same := "instagram.com/stories/manjo.expo/3241234567890123456"

	for name, raw := range map[string]string{
		"plain":            "https://instagram.com/stories/manjo.expo/3241234567890123456",
		"with www":         "https://www.instagram.com/stories/manjo.expo/3241234567890123456",
		"host in capitals": "https://WWW.Instagram.COM/stories/manjo.expo/3241234567890123456",
		// The share parameter differs EVERY time the same story is shared, so a
		// key that kept it would let one story be claimed over and over.
		"share parameter": "https://www.instagram.com/stories/manjo.expo/3241234567890123456?igsh=MzRlODBiNWFlZA==",
		"fragment":        "https://instagram.com/stories/manjo.expo/3241234567890123456#top",
		"trailing slash":  "https://instagram.com/stories/manjo.expo/3241234567890123456/",
	} {
		t.Run(name, func(t *testing.T) {
			key, err := normaliseStoryLink(raw)
			require.NoError(t, err)
			assert.Equal(t, same, key)
		})
	}
}

func TestTheStoryPathKeepsItsCase(t *testing.T) {
	// Usernames in a story path are case-insensitive, but story IDS are not.
	// Folding the path would merge two different stories into one key and
	// refuse the second visitor's genuine claim.
	lower, err := normaliseStoryLink("https://instagram.com/stories/manjo.expo/abc")
	require.NoError(t, err)
	upper, err := normaliseStoryLink("https://instagram.com/stories/manjo.expo/ABC")
	require.NoError(t, err)

	assert.NotEqual(t, lower, upper)
}

func TestWhatIsNotALinkIsRefused(t *testing.T) {
	// WHAT THIS NO LONGER REFUSES is the point (clarified 2026-09-16): the
	// Instagram-Story shape is not a rule any more, so the cases below are only
	// the ones that are not addresses at all.
	for name, raw := range map[string]string{
		"empty":                          "",
		"not a URL at all":               "stories",
		"no scheme":                      "instagram.com/stories/manjo.expo/324",
		"no host":                        "https://",
		"a scheme a browser cannot open": "javascript:alert(1)",
		"a file":                         "file:///etc/passwd",
	} {
		t.Run(name, func(t *testing.T) {
			_, err := normaliseStoryLink(raw)

			require.Error(t, err, "%q must not be accepted as a link", raw)
			// The visitor reads this sentence; contracts/frontend.md §7 fixes it.
			assert.Contains(t, err.Error(), "Please enter a valid link.")
		})
	}
}

func TestAnyValidLinkIsAccepted(t *testing.T) {
	/*
		The rule this REPLACED refused every one of these, and a visitor pasting
		what their phone's share sheet gave them was told their claim was wrong
		when it was not. Nothing is verified from the link (FR-050); it exists so
		one story cannot be claimed twice.
	*/
	for name, raw := range map[string]string{
		"a story":           "https://instagram.com/stories/manjo.expo/324",
		"a shortlink":       "https://l.instagram.com/?u=abc",
		"a profile":         "https://instagram.com/manjo.expo",
		"a post":            "https://instagram.com/p/Cxyz123/",
		"another platform":  "https://www.tiktok.com/@manjo/video/7",
		"plain http":        "http://instagram.com/stories/manjo.expo/324",
		"an unknown domain": "https://stories.example.com/abc",
	} {
		t.Run(name, func(t *testing.T) {
			key, err := normaliseStoryLink(raw)

			require.NoError(t, err, "%q is a link and must be accepted", raw)
			assert.NotEmpty(t, key)
		})
	}
}

func TestTheKeyIsUnchangedForTheLinksAlreadyStored(t *testing.T) {
	// The normalised form is `host + path`, which for an Instagram address is
	// exactly what `"instagram.com" + path` produced — so widening what is
	// ACCEPTED did not re-key anything already claimed.
	key, err := normaliseStoryLink("https://www.instagram.com/stories/manjo.expo/324?igsh=abc")

	require.NoError(t, err)
	assert.Equal(t, "instagram.com/stories/manjo.expo/324", key)
}

func TestSurroundingSpaceIsIgnored(t *testing.T) {
	// A pasted link arrives with a trailing space often enough that refusing it
	// would read as the product being broken.
	key, err := normaliseStoryLink("  https://instagram.com/stories/manjo.expo/324  ")

	require.NoError(t, err)
	assert.Equal(t, "instagram.com/stories/manjo.expo/324", key)
}
