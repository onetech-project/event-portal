package cache

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/manjo/ticketing/backend/pkg/db"
)

// SignedLink is a reusable signed GET link for one brand object (spec 032
// FR-012), and when it stops being valid.
//
// NOT A DOMAIN DTO, and the constitution says so for this surface by name
// (Principle VII, amendment 11.0.0). Every other cached value is a domain's own
// DTO so that sqlc structs — and with them the storage schema — never become a
// second contract. This value belongs to no domain: shared infrastructure writes
// it (pkg/objectstore.BrandLinks) and reads it back, and it carries no schema.
type SignedLink struct {
	URL       string    `json:"url"`
	ExpiresAt time.Time `json:"expires_at"`
}

// Links holds signed brand-image links for reuse (spec 032 FR-012 to FR-016;
// Constitution Principle VII, surface `brand_links`).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS SURFACE EXISTS, AND WHY IT IS UNLIKE EVERY OTHER.
//
// A signed link embeds the moment it was signed, so two signings of one object
// are two addresses, and a browser caches by address. Signing is free — HMAC,
// no network — so the cache saves no work; what it buys is the SAME address
// handed to every viewer for days, so their browsers keep the image.
//
// It is a single-record surface keyed by object key (and the identity of the
// signer that made the link — BrandLinks chooses the key), and it is never
// invalidated: keys are unique per upload, so a replaced or moved file is a new
// key and the old entry is simply never asked for again. An entry goes stale by
// TIME — its signature expires — and that is handled by the READER, which serves
// an entry only while it has at least the minimum remaining life left and
// replaces it otherwise. The TTL an entry is stored with only evicts entries
// nobody reads again; it is not what keeps a served link valid.
//
// Everything else Principle VII requires holds: derived and re-signable at any
// time, so a flush costs one signature and one download per viewer; fail-open;
// killable (NoOpLinks); never used inside a database transaction. Evidence
// links — payment proofs, story screenshots — never enter it.
// ─────────────────────────────────────────────────────────────────────────────
type Links interface {
	// GetMany returns the cached entries for the keys that have one, in ONE
	// round trip. A miss is absent from the map, never an error; a store failure
	// is an error the caller treats as "all missed".
	GetMany(ctx context.Context, keys []string) (map[string]SignedLink, error)

	// PutManyIfAbsent stores each link whose key has no entry yet, all in ONE
	// round trip, and returns the entries that were already there — the keys
	// this call LOST — read back in one more, only when there are any. A loser
	// reads the winner's link from the result and must still check it is fresh
	// enough before serving it. An entry that cannot be decoded comes back as
	// the zero SignedLink, which no reader judges fresh.
	//
	// A key absent from the result was stored by this call, or was gone again
	// before it could be read back; either way the caller's own link is the one
	// to serve.
	PutManyIfAbsent(ctx context.Context, links map[string]SignedLink, ttl time.Duration) (map[string]SignedLink, error)

	// PutMany stores every link unconditionally, in ONE round trip. Used only
	// to replace entries that are present but too close to expiry to serve.
	PutMany(ctx context.Context, links map[string]SignedLink, ttl time.Duration) error
}

// NoOpLinks is the kill switch: every read misses and every write is dropped,
// so each view signs afresh. Images still render; only reuse is lost.
type NoOpLinks struct{}

func (NoOpLinks) GetMany(context.Context, []string) (map[string]SignedLink, error) {
	return nil, nil
}

func (NoOpLinks) PutManyIfAbsent(context.Context, map[string]SignedLink, time.Duration) (map[string]SignedLink, error) {
	return nil, nil
}

func (NoOpLinks) PutMany(context.Context, map[string]SignedLink, time.Duration) error { return nil }

var _ Links = NoOpLinks{}

// errLinksUnreachable is what a link read or write reports while the breaker is
// open. The caller treats it like any other cache failure: it signs afresh and
// serves that link (fail open).
var errLinksUnreachable = errors.New("cache: store unreachable")

// Links returns the brand-link store on this connection — the READ-CACHE
// connection, never the ranking one: an entry here is derived and flush-safe,
// exactly the disposability the read cache has and the ranking does not.
func (c *Redis) Links() Links { return redisLinks{c: c} }

type redisLinks struct{ c *Redis }

var _ Links = redisLinks{}

// linkKey is where one link lives. The key is BrandLinks' to choose — the
// signer's identity and the object key — so it is per OBJECT, never per event,
// and no write ever has to find it: a new file is a new key.
func linkKey(key string) string { return "link:" + key }

// GetMany reads every key in ONE round trip (MGET) — a listing page's links cost
// one call, not one per card (spec 032 FR-021a).
func (r redisLinks) GetMany(ctx context.Context, keys []string) (map[string]SignedLink, error) {
	if db.InTransaction(ctx) {
		return nil, ErrInTransaction
	}
	out := make(map[string]SignedLink, len(keys))
	if len(keys) == 0 {
		return out, nil
	}
	if !r.c.reachable() {
		r.c.metrics.bypass(FamilyBrandLinks)
		return nil, errLinksUnreachable
	}
	full := make([]string, len(keys))
	for i, k := range keys {
		full[i] = linkKey(k)
	}
	values, err := r.c.client.MGet(ctx, full...).Result()
	if err != nil {
		r.c.metrics.failed("mget")
		r.c.markUnreachable()
		return nil, err
	}
	for i, v := range values {
		raw, ok := v.(string)
		if !ok {
			r.c.metrics.miss(FamilyBrandLinks)
			continue
		}
		var l SignedLink
		if err := json.Unmarshal([]byte(raw), &l); err != nil || l.URL == "" {
			// A value this code cannot read is a miss, never a link: the caller
			// signs a fresh one and overwrites it.
			r.c.metrics.failed("decode")
			r.c.metrics.miss(FamilyBrandLinks)
			continue
		}
		r.c.metrics.hit(FamilyBrandLinks)
		out[keys[i]] = l
	}
	return out, nil
}

// PutManyIfAbsent stores every link with SET NX in one pipeline. Losing a key
// means another instance stored a link first; the losers are read back in one
// more pipeline and returned, so every instance converges on one link — and the
// caller still checks each is fresh enough to serve.
func (r redisLinks) PutManyIfAbsent(ctx context.Context, links map[string]SignedLink, ttl time.Duration) (map[string]SignedLink, error) {
	if err := r.writable(ctx); err != nil {
		return nil, err
	}
	if len(links) == 0 {
		return nil, nil
	}
	set := make(map[string]*redis.BoolCmd, len(links))
	_, err := r.c.client.Pipelined(ctx, func(p redis.Pipeliner) error {
		for key, l := range links {
			raw, err := json.Marshal(l)
			if err != nil {
				return err
			}
			set[key] = p.SetNX(ctx, linkKey(key), raw, ttl)
		}
		return nil
	})
	if err != nil {
		r.c.metrics.failed("set")
		r.c.markUnreachable()
		return nil, err
	}

	var lost []string
	for key, cmd := range set {
		if !cmd.Val() {
			lost = append(lost, key)
		}
	}
	if len(lost) == 0 {
		return nil, nil
	}
	got := make([]*redis.StringCmd, len(lost))
	if _, err := r.c.client.Pipelined(ctx, func(p redis.Pipeliner) error {
		for i, key := range lost {
			got[i] = p.Get(ctx, linkKey(key))
		}
		return nil
	}); err != nil && !errors.Is(err, redis.Nil) {
		r.c.metrics.failed("get")
		r.c.markUnreachable()
		return nil, err
	}

	existing := make(map[string]SignedLink, len(lost))
	for i, key := range lost {
		raw, err := got[i].Result()
		if err != nil {
			// Gone between the SET NX and the GET (evicted, or flushed). Left
			// out: the caller serves its own fresh link, uncached, which is
			// correct.
			continue
		}
		var stored SignedLink
		if err := json.Unmarshal([]byte(raw), &stored); err != nil {
			r.c.metrics.failed("decode")
			stored = SignedLink{}
		}
		existing[key] = stored
	}
	return existing, nil
}

// PutMany stores every link unconditionally in one pipeline — only ever to
// replace entries that are present but too close to expiry to serve.
func (r redisLinks) PutMany(ctx context.Context, links map[string]SignedLink, ttl time.Duration) error {
	if err := r.writable(ctx); err != nil {
		return err
	}
	if len(links) == 0 {
		return nil
	}
	_, err := r.c.client.Pipelined(ctx, func(p redis.Pipeliner) error {
		for key, l := range links {
			raw, err := json.Marshal(l)
			if err != nil {
				return err
			}
			p.Set(ctx, linkKey(key), raw, ttl)
		}
		return nil
	})
	if err != nil {
		r.c.metrics.failed("set")
		r.c.markUnreachable()
		return err
	}
	return nil
}

// writable is the guard every write passes: never inside a transaction, and
// never while the breaker is open.
func (r redisLinks) writable(ctx context.Context) error {
	if db.InTransaction(ctx) {
		return ErrInTransaction
	}
	if !r.c.reachable() {
		return errLinksUnreachable
	}
	return nil
}
