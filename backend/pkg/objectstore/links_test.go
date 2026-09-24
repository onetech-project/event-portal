package objectstore_test

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

/*
BrandLinks is the ONE producer of brand-image links (spec 032 FR-005). Every
surface that shows a banner or a logo reaches it through event.Service, so a
surface cannot sign on its own and drift.

What it must never do is sign a proof or a story screenshot (FR-006, FR-016):
those get a five-minute link for one member of staff, never a week-long one for
every visitor.
*/

// recordingSigner stands in for the store's signer. It records every key it was
// asked to sign, so a test can prove a refused key never reached it.
type recordingSigner struct {
	mu       sync.Mutex
	calls    []string
	ttls     []time.Duration
	err      error
	n        int
	identity string // stands for the host and credentials the signer signs with
}

func (s *recordingSigner) Identity() string { return s.identity }

func (s *recordingSigner) PresignRead(_ context.Context, key string, ttl time.Duration) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.calls = append(s.calls, key)
	s.ttls = append(s.ttls, ttl)
	if s.err != nil {
		return "", s.err
	}
	s.n++
	return "https://store.test/ticketing/" + key + "?X-Amz-Credential=" + s.identity +
		"&X-Amz-Signature=sig" + strings.Repeat("x", s.n), nil
}

const (
	linkTTL   = 168 * time.Hour
	linkReuse = 144 * time.Hour
)

func fixedClock() func() time.Time {
	at := time.Date(2026, 9, 24, 10, 0, 0, 0, time.UTC)
	return func() time.Time { return at }
}

func TestABrandKeyIsSignedForTheBrandLinkLifetime(t *testing.T) {
	for _, key := range []string{"event/ev/2026-09-24/a.png", "brand/ev/2026/09/24/a.png"} {
		signer := &recordingSigner{}
		links := objectstore.NewBrandLinks(signer, nil, linkTTL, linkReuse, fixedClock())

		url, ok, err := links.Link(context.Background(), key)

		require.NoError(t, err, key)
		require.True(t, ok, key)
		assert.Contains(t, url, key)
		require.Len(t, signer.ttls, 1)
		assert.Equal(t, linkTTL, signer.ttls[0], "%s was not signed for the brand-link lifetime", key)
	}
}

// FR-006: evidence never reaches the brand-link signer, by any route.
func TestEvidenceIsNeverSignedAsABrandLink(t *testing.T) {
	for _, key := range []string{
		"tenant/ev/tn/2026-09-24/a.jpg",
		"visitor/ev/2026-09-24/a.jpg",
		"proofs/ev/tn/2026/09/24/a.jpg",
		"stories/ev/2026/09/24/a.jpg",
		"unknown/a.png",
		"",
	} {
		signer := &recordingSigner{}
		links := objectstore.NewBrandLinks(signer, nil, linkTTL, linkReuse, fixedClock())

		url, ok, err := links.Link(context.Background(), key)

		assert.NoError(t, err, key)
		assert.False(t, ok, "%q was given a brand link", key)
		assert.Empty(t, url, key)
		assert.Empty(t, signer.calls, "%q reached the signer", key)
	}
}

func TestLinksSignsOnlyTheBrandKeysOfAMix(t *testing.T) {
	signer := &recordingSigner{}
	links := objectstore.NewBrandLinks(signer, nil, linkTTL, linkReuse, fixedClock())

	got, err := links.Links(context.Background(), []string{
		"event/a/2026-09-24/1.png",
		"tenant/a/t/2026-09-24/2.jpg",
		"brand/b/2026/09/24/3.png",
		"visitor/a/2026-09-24/4.jpg",
	})

	require.NoError(t, err)
	assert.Len(t, got, 2)
	assert.Contains(t, got, "event/a/2026-09-24/1.png")
	assert.Contains(t, got, "brand/b/2026/09/24/3.png")
	assert.ElementsMatch(t, []string{"event/a/2026-09-24/1.png", "brand/b/2026/09/24/3.png"}, signer.calls)
}

// A signer that fails is reported, never a panic and never a half-built link.
// The caller turns it into "no image" and a log line (FR-011).
func TestASignerErrorComesBackAsAnError(t *testing.T) {
	signer := &recordingSigner{err: errors.New("boom")}
	links := objectstore.NewBrandLinks(signer, nil, linkTTL, linkReuse, fixedClock())

	url, ok, err := links.Link(context.Background(), "event/a/2026-09-24/1.png")
	assert.Error(t, err)
	assert.False(t, ok)
	assert.Empty(t, url)

	got, err := links.Links(context.Background(), []string{"event/a/2026-09-24/1.png", "event/b/2026-09-24/2.png"})
	assert.Error(t, err)
	assert.Empty(t, got)
}

func TestNoKeysMeansNoWork(t *testing.T) {
	signer := &recordingSigner{}
	links := objectstore.NewBrandLinks(signer, nil, linkTTL, linkReuse, fixedClock())

	got, err := links.Links(context.Background(), nil)

	require.NoError(t, err)
	assert.Empty(t, got)
	assert.Empty(t, signer.calls)
}

// ─── Reuse (spec 032 FR-012 to FR-016, research R3) ─────────────────────────────

// memLinks is an in-memory cache.Links. Entries never expire on their own — so a
// stale entry stays PRESENT, exactly as it does in Redis when the reader's clock
// runs ahead of the writer's, which is the case the write rule exists for (H1).
type memLinks struct {
	m        map[string]cache.SignedLink
	ttls     map[string]time.Duration
	getCalls int
	writes   int // write CALLS, however many entries each one carries
	lastGet  []string
	hideGet  bool // GetMany sees nothing, as if another instance wrote between the read and the write
	getErr   error
	putErr   error
}

func newMemLinks() *memLinks {
	return &memLinks{m: map[string]cache.SignedLink{}, ttls: map[string]time.Duration{}}
}

func (c *memLinks) GetMany(_ context.Context, keys []string) (map[string]cache.SignedLink, error) {
	c.getCalls++
	c.lastGet = append([]string(nil), keys...)
	if c.getErr != nil {
		return nil, c.getErr
	}
	out := map[string]cache.SignedLink{}
	if c.hideGet {
		return out, nil
	}
	for _, k := range keys {
		if l, ok := c.m[k]; ok {
			out[k] = l
		}
	}
	return out, nil
}

func (c *memLinks) PutManyIfAbsent(_ context.Context, links map[string]cache.SignedLink, ttl time.Duration) (map[string]cache.SignedLink, error) {
	c.writes++
	if c.putErr != nil {
		return nil, c.putErr
	}
	existing := map[string]cache.SignedLink{}
	for key, l := range links {
		if held, ok := c.m[key]; ok {
			existing[key] = held
			continue
		}
		c.m[key], c.ttls[key] = l, ttl
	}
	return existing, nil
}

func (c *memLinks) PutMany(_ context.Context, links map[string]cache.SignedLink, ttl time.Duration) error {
	c.writes++
	if c.putErr != nil {
		return c.putErr
	}
	for key, l := range links {
		c.m[key], c.ttls[key] = l, ttl
	}
	return nil
}

// entry is the cached link for objectKey, wherever BrandLinks filed it — the
// cache key also names the signer, which these tests do not care about.
func (c *memLinks) entry(t *testing.T, objectKey string) (cache.SignedLink, time.Duration) {
	t.Helper()
	for k, l := range c.m {
		if strings.HasSuffix(k, objectKey) {
			return l, c.ttls[k]
		}
	}
	t.Fatalf("nothing is cached for %s", objectKey)
	return cache.SignedLink{}, 0
}

// movableClock is a clock a test can move forward.
type movableClock struct{ at time.Time }

func (c *movableClock) now() time.Time { return c.at }

func reusing(signer *recordingSigner, c *memLinks, clock *movableClock) *objectstore.BrandLinks {
	return objectstore.NewBrandLinks(signer, c, linkTTL, linkReuse, clock.now)
}

const brandKey = "event/a/2026-09-24/1.png"

func TestASecondReadReusesTheLinkWithoutSigning(t *testing.T) {
	signer, c := &recordingSigner{}, newMemLinks()
	clock := &movableClock{at: time.Date(2026, 9, 24, 10, 0, 0, 0, time.UTC)}
	links := reusing(signer, c, clock)

	first, ok, err := links.Link(context.Background(), brandKey)
	require.NoError(t, err)
	require.True(t, ok)

	clock.at = clock.at.Add(linkReuse - time.Second) // still at least a day left
	second, _, err := links.Link(context.Background(), brandKey)
	require.NoError(t, err)

	assert.Equal(t, first, second, "the same object must get the byte-identical link (FR-012)")
	assert.Len(t, signer.calls, 1, "a reused link is not signed again")
	entry, ttl := c.entry(t, brandKey)
	assert.Equal(t, linkReuse, ttl,
		"the entry is evicted when its remaining life would fall below the minimum")
	assert.True(t, entry.ExpiresAt.Equal(time.Date(2026, 9, 24, 10, 0, 0, 0, time.UTC).Add(linkTTL)))
}

// H1: past the reuse window the entry is STILL in the cache (eviction ran on the
// writer's clock). It must be replaced, never served — serving it would hand out
// a link with less than a day left (SC-006).
func TestAStaleEntryStillPresentIsReplacedNotServed(t *testing.T) {
	signer, c := &recordingSigner{}, newMemLinks()
	clock := &movableClock{at: time.Date(2026, 9, 24, 10, 0, 0, 0, time.UTC)}
	links := reusing(signer, c, clock)

	stale, _, err := links.Link(context.Background(), brandKey)
	require.NoError(t, err)

	clock.at = clock.at.Add(linkReuse + time.Second) // under a day left
	fresh, ok, err := links.Link(context.Background(), brandKey)
	require.NoError(t, err)
	require.True(t, ok)

	assert.NotEqual(t, stale, fresh, "a link with under the minimum life left was served")
	assert.Len(t, signer.calls, 2)
	entry, _ := c.entry(t, brandKey)
	assert.Equal(t, fresh, entry.URL, "the stale entry must be overwritten, or the next reader serves it")
	assert.True(t, entry.ExpiresAt.Equal(clock.at.Add(linkTTL)))
}

// Another instance wrote between this one's read and its write. Its link is
// valid, so this instance serves THAT one — every viewer converges on one link.
func TestALostRaceToAValidEntryServesTheWinnersLink(t *testing.T) {
	c := newMemLinks()
	clock := &movableClock{at: time.Date(2026, 9, 24, 10, 0, 0, 0, time.UTC)}
	// The other instance: the same configuration, and it signed first. Its
	// signer has already made links, so its URL is told apart from this one's.
	winner, _, err := reusing(&recordingSigner{n: 99}, c, clock).Link(context.Background(), brandKey)
	require.NoError(t, err)
	c.hideGet = true
	signer := &recordingSigner{}

	got, ok, err := reusing(signer, c, clock).Link(context.Background(), brandKey)

	require.NoError(t, err)
	require.True(t, ok)
	assert.Equal(t, winner, got)
	assert.Len(t, signer.calls, 1, "this instance missed, so it signed")
	entry, _ := c.entry(t, brandKey)
	assert.Equal(t, winner, entry.URL, "a valid winner must not be overwritten")
}

// Fail open: a cache that cannot answer costs reuse, never the image.
func TestACacheThatFailsStillYieldsALink(t *testing.T) {
	for name, c := range map[string]*memLinks{
		"read fails":  {m: map[string]cache.SignedLink{}, ttls: map[string]time.Duration{}, getErr: errors.New("down")},
		"write fails": {m: map[string]cache.SignedLink{}, ttls: map[string]time.Duration{}, putErr: errors.New("down")},
	} {
		t.Run(name, func(t *testing.T) {
			signer := &recordingSigner{}
			links := reusing(signer, c, &movableClock{at: time.Now()})

			got, ok, err := links.Link(context.Background(), brandKey)

			require.NoError(t, err, "a cache failure is not the caller's error")
			require.True(t, ok)
			assert.Contains(t, got, brandKey)
		})
	}
}

// FR-021a: a listing page's links come from ONE cache read.
func TestLinksReadsThePageInOneCacheCall(t *testing.T) {
	signer, c := &recordingSigner{}, newMemLinks()
	links := reusing(signer, c, &movableClock{at: time.Now()})

	_, err := links.Links(context.Background(), []string{
		"event/a/2026-09-24/1.png", "event/b/2026-09-24/2.png", "brand/c/2026/09/24/3.png",
	})
	require.NoError(t, err)

	assert.Equal(t, 1, c.getCalls)
}

// A cold page — after a flush, a deploy, or once the reuse window rolls over —
// is the busiest guest read with nothing cached. Its fresh links must be written
// in ONE call, not one per card: the reads already are (FR-021a).
func TestAPageOfMissesIsWrittenInOneCacheCall(t *testing.T) {
	signer, c := &recordingSigner{}, newMemLinks()
	links := reusing(signer, c, &movableClock{at: time.Now()})

	got, err := links.Links(context.Background(), []string{
		"event/a/2026-09-24/1.png", "event/b/2026-09-24/2.png", "brand/c/2026/09/24/3.png",
	})
	require.NoError(t, err)

	assert.Len(t, got, 3)
	assert.Len(t, c.m, 3, "every fresh link must still be cached")
	assert.Equal(t, 1, c.writes, "a page of misses cost one cache write per card")
}

// Rotating the store's credentials, or correcting its public address, changes
// every link a signer makes. A link cached before that must never be served
// after it: it names the old host, or carries a signature the store no longer
// accepts, and nothing else would retire it for up to the reuse window.
func TestALinkCachedByAnotherSignerIsNeverServed(t *testing.T) {
	c := newMemLinks()
	clock := &movableClock{at: time.Date(2026, 9, 24, 10, 0, 0, 0, time.UTC)}
	before := &recordingSigner{identity: "old-credentials"}
	after := &recordingSigner{identity: "new-credentials"}

	stale, _, err := reusing(before, c, clock).Link(context.Background(), brandKey)
	require.NoError(t, err)

	got, ok, err := reusing(after, c, clock).Link(context.Background(), brandKey)
	require.NoError(t, err)
	require.True(t, ok)

	assert.NotEqual(t, stale, got, "a link signed with the old credentials was served")
	assert.Contains(t, got, "X-Amz-Credential=new-credentials")
	assert.Len(t, after.calls, 1, "the new signer must sign its own link")
}

// FR-016: evidence never reaches the cache — not read, not written.
func TestEvidenceNeverReachesTheCache(t *testing.T) {
	signer, c := &recordingSigner{}, newMemLinks()
	links := reusing(signer, c, &movableClock{at: time.Now()})

	got, err := links.Links(context.Background(), []string{
		"tenant/a/t/2026-09-24/1.jpg", "visitor/a/2026-09-24/2.jpg", "proofs/a/t/2026/09/24/3.jpg",
	})

	require.NoError(t, err)
	assert.Empty(t, got)
	assert.Empty(t, c.m, "an evidence link was stored")
	for _, k := range c.lastGet {
		assert.False(t, strings.Contains(k, "tenant/") || strings.Contains(k, "visitor/") || strings.Contains(k, "proofs/"),
			"an evidence key was looked up: %s", k)
	}
}
