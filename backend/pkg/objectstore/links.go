package objectstore

import (
	"context"
	"errors"
	"time"

	"github.com/manjo/ticketing/backend/pkg/cache"
)

// Signer makes one signed GET link. *MinIO satisfies it.
type Signer interface {
	PresignRead(ctx context.Context, key string, ttl time.Duration) (string, error)

	// Identity names what the links it makes depend on (host, bucket, region,
	// credentials) without revealing any of it. Links are cached under it, so a
	// signer that signs differently is never handed another's links.
	Identity() string
}

// BrandLinks is the ONE producer of brand-image links (spec 032 FR-005).
//
// Every surface that shows a banner or a logo — the guest listing and detail,
// the leaderboard, the console — reaches it through event.Service, so no surface
// signs on its own and none can drift.
//
// It signs ONLY brand keys (FR-006). A payment proof or a story screenshot that
// reaches it by any route is refused before the signer is asked: evidence gets a
// five-minute link minted for one member of staff (PresignRead, directly), never
// a week-long one handed to every visitor.
type BrandLinks struct {
	signer Signer
	cache  cache.Links
	scope  string // the signer's identity, prefixed to every cache key
	ttl    time.Duration
	reuse  time.Duration
	now    func() time.Time
}

// NewBrandLinks builds the producer. ttl is how long a link is valid and reuse
// how long one link is handed out again (spec 032 FR-010). A nil cache means
// every read signs afresh.
func NewBrandLinks(signer Signer, c cache.Links, ttl, reuse time.Duration, now func() time.Time) *BrandLinks {
	if c == nil {
		c = cache.NoOpLinks{}
	}
	if now == nil {
		now = time.Now
	}
	return &BrandLinks{signer: signer, cache: c, scope: signer.Identity() + ":",
		ttl: ttl, reuse: reuse, now: now}
}

// cacheKey is where an object's link is cached: under the identity of the
// signer that made it as well as the object. A link signed with rotated
// credentials, or for a host since corrected, names a signer that no longer
// exists, so it is never read again and ages out on its TTL. Nothing has to be
// flushed by hand.
func (b *BrandLinks) cacheKey(objectKey string) string { return b.scope + objectKey }

// Link returns the signed link for one brand object. ok is false, with no error,
// for a key that is not a brand asset.
func (b *BrandLinks) Link(ctx context.Context, key string) (string, bool, error) {
	if !IsBrandKey(key) {
		return "", false, nil
	}
	links, err := b.Links(ctx, []string{key})
	url, ok := links[key]
	return url, ok, err
}

// Links returns signed links for the brand keys among keys, keyed by object key.
// Non-brand keys are skipped silently. A key that could not be signed is absent
// from the map, and its error is joined into the returned one — the caller shows
// no image for it and logs (FR-011).
//
// REUSE (spec 032 FR-012, research R3). A link is handed out again while it has
// at least the MINIMUM REMAINING LIFE left (ttl − reuse: a day, by default), so
// every viewer of an image gets the same address and their browser keeps it.
// That check runs on EVERY read. The TTL a cache entry is stored with only evicts
// entries nobody reads again; it is not what keeps a served link valid.
//
// The write rule, on a miss:
//
//  1. sign a fresh link;
//  2. PutManyIfAbsent — where it wins, serve the fresh link;
//  3. where it loses, serve the winner's entry ONLY if it passes the same check;
//  4. otherwise overwrite it with the fresh link (PutMany), and serve that.
//
// Step 3's check is the whole reason for step 4. An entry a reader judged too old
// is usually STILL in the cache, because its eviction was computed from the
// writer's clock; with the reader's clock even slightly ahead, SET NX fails
// against it, and serving what it returns would hand out exactly the link just
// rejected, with under a day left (SC-006).
//
// Each step covers the whole page at once, so a cold listing costs a bounded
// handful of cache round trips — never one per card (FR-021a).
//
// FAIL OPEN: a cache that cannot answer costs reuse, never the image — the
// freshly signed link is served, uncached.
func (b *BrandLinks) Links(ctx context.Context, keys []string) (map[string]string, error) {
	out := make(map[string]string, len(keys))
	brand := make([]string, 0, len(keys))
	seen := make(map[string]bool, len(keys))
	for _, key := range keys {
		if IsBrandKey(key) && !seen[key] {
			seen[key] = true
			brand = append(brand, key)
		}
	}
	if len(brand) == 0 {
		return out, nil
	}

	now := b.now()
	minLife := b.ttl - b.reuse
	fresh := func(l cache.SignedLink) bool {
		return l.URL != "" && l.ExpiresAt.Sub(now) >= minLife
	}

	cacheKeys := make([]string, len(brand))
	for i, key := range brand {
		cacheKeys[i] = b.cacheKey(key)
	}
	cached, err := b.cache.GetMany(ctx, cacheKeys)
	if err != nil {
		cached = nil // fail open: sign everything afresh
	}

	var errs []error
	signed := make(map[string]cache.SignedLink) // by cache key
	for _, key := range brand {
		if l, ok := cached[b.cacheKey(key)]; ok && fresh(l) {
			out[key] = l.URL
			continue
		}
		url, err := b.signer.PresignRead(ctx, key, b.ttl)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		out[key] = url
		signed[b.cacheKey(key)] = cache.SignedLink{URL: url, ExpiresAt: now.Add(b.ttl)}
	}
	if len(signed) == 0 {
		return out, errors.Join(errs...)
	}

	// Evicted when its remaining life would fall below the minimum.
	evictAfter := b.reuse
	existing, err := b.cache.PutManyIfAbsent(ctx, signed, evictAfter)
	if err != nil {
		return out, errors.Join(errs...) // fail open: serve the fresh links, uncached
	}
	stale := make(map[string]cache.SignedLink)
	for _, key := range brand {
		winner, lost := existing[b.cacheKey(key)]
		switch {
		case !lost:
			// Stored by this call (or gone again): its fresh link stands.
		case fresh(winner):
			out[key] = winner.URL
		default:
			stale[b.cacheKey(key)] = signed[b.cacheKey(key)]
		}
	}
	if len(stale) > 0 {
		_ = b.cache.PutMany(ctx, stale, evictAfter)
	}
	return out, errors.Join(errs...)
}
