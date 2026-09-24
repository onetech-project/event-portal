package cache

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/db"
)

/*
The `brand_links` surface (spec 032 FR-012 to FR-016; Principle VII, amendment
11.0.0): one reusable signed link per brand object, keyed by the object.

These pin the storage contract BrandLinks builds its reuse rule on. The rule
itself — serve only while enough life is left, never serve a stale entry — lives
in pkg/objectstore and is tested there.
*/

func link(url string, expires time.Time) SignedLink {
	return SignedLink{URL: url, ExpiresAt: expires.UTC().Truncate(time.Second)}
}

// roundTrips counts what the client puts on the wire: one per command sent on
// its own, one per pipeline however many commands it carries. miniredis counts
// commands, which cannot tell a pipeline from a loop.
type roundTrips struct{ n int }

func (r *roundTrips) DialHook(next redis.DialHook) redis.DialHook { return next }

func (r *roundTrips) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		r.n++
		return next(ctx, cmd)
	}
}

func (r *roundTrips) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return func(ctx context.Context, cmds []redis.Cmder) error {
		r.n++
		return next(ctx, cmds)
	}
}

// countRoundTrips starts counting on c. The connection is opened first, so its
// handshake (HELLO, CLIENT SETINFO) is not mistaken for the code under test.
func countRoundTrips(t *testing.T, c *Redis) *roundTrips {
	t.Helper()
	require.NoError(t, c.client.Ping(context.Background()).Err())
	r := &roundTrips{}
	c.client.AddHook(r)
	return r
}

func TestLinksGetManyReadsEveryKeyInOneRoundTrip(t *testing.T) {
	c, _ := newTestCache(t)
	ctx := context.Background()
	links := c.Links()
	at := time.Now().Add(7 * 24 * time.Hour)

	_, err := links.PutManyIfAbsent(ctx, map[string]SignedLink{
		"event/a/2026-09-24/1.png": link("https://s/1", at),
		"event/b/2026-09-24/2.png": link("https://s/2", at),
	}, time.Hour)
	require.NoError(t, err)

	trips := countRoundTrips(t, c)
	got, err := links.GetMany(ctx, []string{"event/a/2026-09-24/1.png", "event/b/2026-09-24/2.png", "event/c/none.png"})
	require.NoError(t, err)

	assert.Equal(t, 1, trips.n, "a listing page must cost ONE round trip (FR-021a)")
	assert.Len(t, got, 2, "a key with no entry is absent, never an error")
	assert.Equal(t, "https://s/1", got["event/a/2026-09-24/1.png"].URL)
	assert.True(t, got["event/b/2026-09-24/2.png"].ExpiresAt.Equal(at.UTC().Truncate(time.Second)))
}

func TestLinksAreStoredUnderTheirKeyWithTheGivenTTL(t *testing.T) {
	c, srv := newTestCache(t)
	ctx := context.Background()

	existing, err := c.Links().PutManyIfAbsent(ctx, map[string]SignedLink{
		"s1:event/a/2026-09-24/1.png": link("https://s/1", time.Now().Add(time.Hour)),
	}, 6*24*time.Hour)
	require.NoError(t, err)
	require.Empty(t, existing, "nothing was there before, so this call stored it")

	require.True(t, srv.Exists("link:s1:event/a/2026-09-24/1.png"))
	assert.Equal(t, 6*24*time.Hour, srv.TTL("link:s1:event/a/2026-09-24/1.png"),
		"the TTL only evicts; it must be what the caller computed")
}

// A cold listing page writes every card's link at once. One round trip, not one
// per card — the same bound the read has.
func TestPutManyIfAbsentWritesAPageInOneRoundTrip(t *testing.T) {
	c, srv := newTestCache(t)
	at := time.Now().Add(time.Hour)
	trips := countRoundTrips(t, c)

	existing, err := c.Links().PutManyIfAbsent(context.Background(), map[string]SignedLink{
		"a": link("https://s/a", at),
		"b": link("https://s/b", at),
		"c": link("https://s/c", at),
	}, time.Hour)

	require.NoError(t, err)
	assert.Empty(t, existing)
	assert.Equal(t, 1, trips.n, "a page of fresh links cost one round trip per card")
	for _, k := range []string{"link:a", "link:b", "link:c"} {
		assert.True(t, srv.Exists(k), k)
	}
}

// Two instances missing at once must converge on ONE link: the loser gets the
// winner's entry back and does not overwrite it — and the read-back is one more
// round trip for the whole page, not one per lost key.
func TestPutManyIfAbsentKeepsTheFirstLinkAndReturnsIt(t *testing.T) {
	c, _ := newTestCache(t)
	ctx := context.Background()
	links := c.Links()
	at := time.Now().Add(time.Hour)

	_, err := links.PutManyIfAbsent(ctx, map[string]SignedLink{
		"k": link("https://s/first", at),
		"j": link("https://s/first-j", at),
	}, time.Hour)
	require.NoError(t, err)

	trips := countRoundTrips(t, c)
	existing, err := links.PutManyIfAbsent(ctx, map[string]SignedLink{
		"k":   link("https://s/second", at),
		"j":   link("https://s/second-j", at),
		"new": link("https://s/new", at),
	}, time.Hour)
	require.NoError(t, err)

	assert.Equal(t, 2, trips.n, "one round trip to write, one to read back what was already there")
	require.Len(t, existing, 2, "only the keys this call lost come back")
	assert.Equal(t, "https://s/first", existing["k"].URL, "the loser must be handed the winner's link")
	assert.Equal(t, "https://s/first-j", existing["j"].URL)

	got, err := links.GetMany(ctx, []string{"k", "new"})
	require.NoError(t, err)
	assert.Equal(t, "https://s/first", got["k"].URL, "the loser must not overwrite")
	assert.Equal(t, "https://s/new", got["new"].URL, "a key nobody held is stored")
}

// An entry this code cannot read is never a link. It comes back as the zero
// value, which no reader judges fresh, so the caller replaces it rather than
// leaving it to make every read sign afresh until it expires.
func TestAnUnreadableEntryComesBackAsNoLink(t *testing.T) {
	c, srv := newTestCache(t)
	require.NoError(t, srv.Set("link:k", "{not json"))

	existing, err := c.Links().PutManyIfAbsent(context.Background(), map[string]SignedLink{
		"k": link("https://s/fresh", time.Now().Add(time.Hour)),
	}, time.Hour)

	require.NoError(t, err)
	require.Contains(t, existing, "k", "the key was held, so this call lost it")
	assert.Empty(t, existing["k"].URL)
}

// PutMany replaces entries that are present but too close to expiry to serve.
func TestPutManyReplacesEveryEntryInOneRoundTrip(t *testing.T) {
	c, srv := newTestCache(t)
	ctx := context.Background()
	links := c.Links()
	soon := time.Now().Add(time.Hour)

	_, err := links.PutManyIfAbsent(ctx, map[string]SignedLink{
		"k": link("https://s/stale-k", soon),
		"j": link("https://s/stale-j", soon),
	}, time.Hour)
	require.NoError(t, err)

	trips := countRoundTrips(t, c)
	later := time.Now().Add(7 * 24 * time.Hour)
	require.NoError(t, links.PutMany(ctx, map[string]SignedLink{
		"k": link("https://s/fresh-k", later),
		"j": link("https://s/fresh-j", later),
	}, 6*24*time.Hour))

	assert.Equal(t, 1, trips.n)
	got, err := links.GetMany(ctx, []string{"k", "j"})
	require.NoError(t, err)
	assert.Equal(t, "https://s/fresh-k", got["k"].URL)
	assert.Equal(t, "https://s/fresh-j", got["j"].URL)
	assert.Equal(t, 6*24*time.Hour, srv.TTL("link:k"))
}

func TestLinksRefuseToRunInsideATransaction(t *testing.T) {
	c, _ := newTestCache(t)
	links := c.Links()
	one := map[string]SignedLink{"k": link("u", time.Now())}

	var getErr, putIfAbsentErr, putErr error
	err := db.InTx(context.Background(), fakeBeginner{tx: &fakeTx{}}, func(ctx context.Context, _ pgx.Tx) error {
		_, getErr = links.GetMany(ctx, []string{"k"})
		_, putIfAbsentErr = links.PutManyIfAbsent(ctx, one, time.Hour)
		putErr = links.PutMany(ctx, one, time.Hour)
		return nil
	})
	require.NoError(t, err)

	require.ErrorIs(t, getErr, ErrInTransaction)
	require.ErrorIs(t, putIfAbsentErr, ErrInTransaction)
	require.ErrorIs(t, putErr, ErrInTransaction)
}

// A store that will not answer is an ERROR the caller treats as a miss — the
// link is then signed fresh (fail open). Never a silent success.
func TestAnUnreachableStoreIsReportedNotHidden(t *testing.T) {
	c, srv := newTestCache(t)
	links := c.Links()
	srv.Close()

	_, err := links.GetMany(context.Background(), []string{"k"})
	assert.Error(t, err)
	_, err = links.PutManyIfAbsent(context.Background(),
		map[string]SignedLink{"k": link("u", time.Now())}, time.Hour)
	assert.Error(t, err)
}

func TestNoOpLinksMissEverythingAndStoreNothing(t *testing.T) {
	var links Links = NoOpLinks{}
	ctx := context.Background()

	got, err := links.GetMany(ctx, []string{"k"})
	require.NoError(t, err)
	assert.Empty(t, got)

	existing, err := links.PutManyIfAbsent(ctx, map[string]SignedLink{"k": link("https://s/1", time.Now())}, time.Hour)
	require.NoError(t, err)
	assert.Empty(t, existing, "with no cache, every caller's own link is the one to serve")
}

func TestTheBrandLinksFamilyIsRegistered(t *testing.T) {
	assert.Contains(t, Families, FamilyBrandLinks)
	assert.Equal(t, Family("brand_links"), FamilyBrandLinks)
}
