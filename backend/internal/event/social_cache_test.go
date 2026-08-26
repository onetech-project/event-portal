package event_test

import (
	"context"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/testsupport"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/db"
)

// --- spec 024: the social platform master is served from the cache -----------
//
// The trap these tests exist to catch is the same one spec 023 recorded: a cache
// that never populates and a cache that works perfectly return the SAME platform
// list. Asserting on the returned names proves nothing at all. Every test below
// therefore asserts on the MECHANISM — how often the store was consulted, how
// often it was written, whether anything was invalidated, and whether a value
// only the store could have produced comes back.

// fakeSocialLists is a map-backed cache.Lists that counts what it was asked to
// do. Deliberately not a mock of Redis: the point is to observe this domain's
// use of the interface, not to re-test pkg/cache.
type fakeSocialLists struct {
	mu      sync.Mutex
	entries map[string][]byte
	gets    int
	sets    int
	// invalidated records any scope the domain invalidated. It must stay EMPTY
	// on every read path — see TestSocialPlatformReadsNeverInvalidate.
	invalidated []cache.Scope
}

func newFakeSocialLists() *fakeSocialLists {
	return &fakeSocialLists{entries: map[string][]byte{}}
}

func (f *fakeSocialLists) Get(_ context.Context, k cache.Key) ([]byte, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.gets++
	v, ok := f.entries[k.EntryPrefix()]
	return v, ok, nil
}

func (f *fakeSocialLists) Set(_ context.Context, k cache.Key, v []byte) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sets++
	f.entries[k.EntryPrefix()] = v
	return nil
}

func (f *fakeSocialLists) Invalidate(_ context.Context, scopes ...cache.Scope) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.invalidated = append(f.invalidated, scopes...)
	// EVICT, do not merely record. The real store invalidates by bumping a
	// generation counter that every derived key embeds, so the old entries stop
	// resolving immediately. A fake that only counted calls would keep serving
	// the pre-write list, and a test asserting post-write behaviour would fail
	// for a reason that exists nowhere outside the fake. Clearing everything is
	// faithful enough here: this fake only ever holds the master surface.
	f.entries = map[string][]byte{}
	return nil
}

func (f *fakeSocialLists) FlushAll(context.Context) (int64, error) { return 0, nil }
func (f *fakeSocialLists) Ping(context.Context) error              { return nil }
func (f *fakeSocialLists) Enabled() bool                           { return true }
func (f *fakeSocialLists) Trusted() bool                           { return true }

func (f *fakeSocialLists) counts() (gets, sets int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.gets, f.sets
}

// seed writes directly, bypassing the counters, so a test can plant something
// the database could never return.
func (f *fakeSocialLists) seed(k cache.Key, v []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.entries[k.EntryPrefix()] = v
}

// restoreSocialPlatforms puts the platform master back exactly as migration
// 000018 left it.
//
// THIS IS NOT OPTIONAL FOR ANY TEST THAT WRITES TO THE MASTER LIST.
// `master_social_media` is deliberately excluded from testsupport.Truncate —
// it is migration-seeded data, and truncating it would leave every event page
// with no marks. The flip side, which spec 024's CRUD introduced, is that a test
// which creates, renames or retires a platform LEAKS that change into every
// later test in the package, and the failures land somewhere else entirely:
// "expected 9 platforms, got 10" in a test that never wrote anything.
//
// Registered with t.Cleanup so it runs even when the test fails part-way.
func restoreSocialPlatforms(t *testing.T, pool *testsupport.Pool) {
	t.Helper()
	t.Cleanup(func() {
		ctx := context.Background()
		// Dependent links FIRST: the foreign key is ON DELETE RESTRICT, so a
		// platform a test linked to an event cannot be deleted while that link
		// stands. A link on a platform above the seeded nine is itself test data.
		_, err := pool.Exec(ctx, `DELETE FROM event_social_media WHERE platform_id > 9`)
		require.NoError(t, err)
		_, err = pool.Exec(ctx, `DELETE FROM master_social_media WHERE id > 9`)
		require.NoError(t, err)
		// And any edit to the seeded nine, including a retirement.
		_, err = pool.Exec(ctx, `
			UPDATE master_social_media AS m SET
				name = v.name, icon = v.icon, is_active = TRUE,
				updated_at = NULL, updated_by = NULL
			FROM (VALUES
				(1::smallint, 'WhatsApp',  'brand:whatsapp'),
				(2::smallint, 'Instagram', 'brand:instagram'),
				(3::smallint, 'Twitter/X', 'brand:x-twitter'),
				(4::smallint, 'YouTube',   'brand:youtube'),
				(5::smallint, 'TikTok',    'brand:tiktok'),
				(6::smallint, 'Facebook',  'brand:facebook'),
				(7::smallint, 'LinkedIn',  'brand:linkedin'),
				(8::smallint, 'GitHub',    'brand:github'),
				(9::smallint, 'Other',     'lucide:link-2')
			) AS v(id, name, icon)
			WHERE m.id = v.id`)
		require.NoError(t, err)
		_, err = pool.Exec(ctx, `SELECT setval(pg_get_serial_sequence('master_social_media','id'), 9)`)
		require.NoError(t, err)
	})
}

func cachedSocialService(t *testing.T, fc cache.Lists) (*event.Service, *testsupport.Pool) {
	t.Helper()
	pool := testsupport.RequirePool(t)
	svc := event.NewService(pool, event.NewRepository(pool), nil, testsupport.DiscardLogger()).WithCache(fc)
	return svc, pool
}

// A miss must POPULATE, not merely read past the store.
//
// The second read is served a sentinel no database row could produce, so a pass
// means the value provably came from the store. An implementation that reads
// through on every miss without ever storing satisfies every other test in this
// file and fails this one — which is exactly the shape of "correct but
// accelerating nothing".
func TestSocialPlatformsServedFromTheCacheOnceWarm(t *testing.T) {
	fc := newFakeSocialLists()
	svc, _ := cachedSocialService(t, fc)
	ctx := context.Background()

	first, err := svc.ListSocialPlatforms(ctx)
	require.NoError(t, err)
	require.NotEmpty(t, first, "the platform master is seeded by migration 000018")

	gets, sets := fc.counts()
	assert.Equal(t, 1, gets, "the first read consults the store")
	assert.Equal(t, 1, sets, "the miss populates it")

	// is_active MUST be present and true: the dropdown projection filters on it
	// above the cache, so a sentinel without it is silently filtered away and the
	// test fails looking like the cache never served anything.
	fc.seed(cache.SocialPlatformsKey(),
		[]byte(`[{"id":99,"name":"SENTINEL","icon":"lucide:link-2","is_active":true}]`))

	second, err := svc.ListSocialPlatforms(ctx)
	require.NoError(t, err)
	require.Len(t, second, 1, "the warm read must come from the store, not the database")
	assert.Equal(t, "SENTINEL", second[0].Name,
		"a value only the store could hold proves the read was served from it")

	_, sets = fc.counts()
	assert.Equal(t, 1, sets, "a hit must not rewrite the entry")
}

// Reading must NEVER invalidate.
//
// The two are opposite operations, and conflating them is unusually damaging
// here because this surface shares gen:master with both gender projections: a
// bump on a miss would orphan them too, all three would evict each other
// forever, and every functional test would still pass because all three would
// keep returning correct data from the database.
func TestSocialPlatformReadsNeverInvalidate(t *testing.T) {
	fc := newFakeSocialLists()
	svc, _ := cachedSocialService(t, fc)
	ctx := context.Background()

	_, err := svc.ListSocialPlatforms(ctx) // miss, then populate
	require.NoError(t, err)
	_, err = svc.ListSocialPlatforms(ctx) // hit
	require.NoError(t, err)

	fc.mu.Lock()
	defer fc.mu.Unlock()
	assert.Empty(t, fc.invalidated,
		"a read path must never invalidate: this surface has no write path, and service start is what refreshes it")
}

// The platform read must never be issued from inside a database transaction.
//
// cache.Through returns ErrInTransaction — a HARD error, not a degradation — so
// a later refactor that hoists a platform lookup into the write transaction
// would turn an ordinary create into a 500. This test exists solely to stop
// that, and it is the reason CreateEventSocialLink resolves the platform BEFORE
// opening any transaction.
func TestSocialPlatformReadInsideATransactionIsRefused(t *testing.T) {
	fc := newFakeSocialLists()
	svc, pool := cachedSocialService(t, fc)

	err := db.InTx(context.Background(), pool, func(ctx context.Context, _ pgx.Tx) error {
		_, readErr := svc.ListSocialPlatforms(ctx)
		return readErr
	})

	require.ErrorIs(t, err, cache.ErrInTransaction,
		"a cache read inside a transaction must be refused outright, not silently served")
}

// A service built without WithCache must behave exactly as it did before the
// cache existed. This is what lets every pre-existing event test construct a
// service with no cache and exercise the database path byte-for-byte.
func TestSocialPlatformsWorkWithoutACache(t *testing.T) {
	pool := testsupport.RequirePool(t)
	svc := event.NewService(pool, event.NewRepository(pool), nil, testsupport.DiscardLogger())

	platforms, err := svc.ListSocialPlatforms(context.Background())
	require.NoError(t, err)
	assert.NotEmpty(t, platforms, "the no-op cache must fall through to the database")
}

// --- the write path activates commit-triggered invalidation ------------------
//
// Principle VII's service-start rule applies ONLY while a surface has no writer.
// Its first constraint is that the surface must be invalidated on commit as
// normal the moment one exists. The platform master gained admin CRUD, so these
// tests pin the rule that replaced the startup-only refresh.
//
// Getting this wrong is invisible without them: every read would keep returning
// a correct-looking list, just the pre-write one, until the next restart.

func TestCreatingAPlatformInvalidatesTheMasterScope(t *testing.T) {
	fc := newFakeSocialLists()
	svc, pool := cachedSocialService(t, fc)
	restoreSocialPlatforms(t, pool)
	ctx := context.Background()

	_, err := svc.ListSocialPlatforms(ctx) // warm it
	require.NoError(t, err)

	_, err = svc.CreateSocialPlatform(ctx,
		event.SocialPlatformRequest{Name: "Discord", Icon: "brand:discord"}, nil)
	require.NoError(t, err)

	fc.mu.Lock()
	defer fc.mu.Unlock()
	require.Len(t, fc.invalidated, 1, "a committed create must invalidate exactly once")
	assert.Equal(t, cache.Master(), fc.invalidated[0],
		"the master scope, and only it — a wider scope would discard the event catalogue")
}

func TestUpdatingAPlatformInvalidatesTheMasterScope(t *testing.T) {
	fc := newFakeSocialLists()
	svc, pool := cachedSocialService(t, fc)
	restoreSocialPlatforms(t, pool)
	ctx := context.Background()

	err := svc.UpdateSocialPlatform(ctx, 9,
		event.SocialPlatformRequest{Name: "Other", Icon: "lucide:link"}, nil)
	require.NoError(t, err)

	fc.mu.Lock()
	defer fc.mu.Unlock()
	require.Len(t, fc.invalidated, 1)
	assert.Equal(t, cache.Master(), fc.invalidated[0])
}

func TestRetiringAPlatformInvalidatesTheMasterScope(t *testing.T) {
	fc := newFakeSocialLists()
	svc, pool := cachedSocialService(t, fc)
	restoreSocialPlatforms(t, pool)
	ctx := context.Background()

	require.NoError(t, svc.SetSocialPlatformActive(ctx, 9, false, nil))

	fc.mu.Lock()
	inv := len(fc.invalidated)
	fc.mu.Unlock()
	require.Equal(t, 1, inv)

}

// A REFUSED write must not invalidate. Bumping the generation on a rejected
// create would evict a perfectly good list — correct output, wasted rebuild, and
// nothing to show it happened.
func TestARefusedPlatformWriteDoesNotInvalidate(t *testing.T) {
	fc := newFakeSocialLists()
	svc, pool := cachedSocialService(t, fc)
	restoreSocialPlatforms(t, pool)
	ctx := context.Background()

	// Duplicate name: WhatsApp is seeded.
	_, err := svc.CreateSocialPlatform(ctx,
		event.SocialPlatformRequest{Name: "WhatsApp", Icon: "brand:whatsapp"}, nil)
	require.Error(t, err)

	// Invalid icon.
	_, err = svc.CreateSocialPlatform(ctx,
		event.SocialPlatformRequest{Name: "Nope", Icon: "definitely-not-real"}, nil)
	require.Error(t, err)

	fc.mu.Lock()
	defer fc.mu.Unlock()
	assert.Empty(t, fc.invalidated, "a refused write must leave the cache alone")
}

// The guest-facing link read must go THROUGH the cache, which is the whole
// grounds on which this surface was admitted. Before the CRUD landed the links
// were resolved with a SQL join and the cache was never touched on an event
// page — correct output, and an accelerator accelerating nothing.
func TestEventLinksResolveThroughTheCachedMasterList(t *testing.T) {
	fc := newFakeSocialLists()
	svc, pool := cachedSocialService(t, fc)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "cache-resolve", "PUBLISHED")
	_, err := svc.CreateEventSocialLink(ctx, ev.ID,
		event.SocialLinkRequest{PlatformID: 2, URL: "https://instagram.com/x"}, nil)
	require.NoError(t, err)

	// Plant a name the database could never return, then read the event's links.
	fc.seed(cache.SocialPlatformsKey(),
		[]byte(`[{"id":2,"name":"SENTINEL","icon":"brand:instagram","is_active":true}]`))

	links, err := svc.ListEventSocialLinks(ctx, ev.ID)
	require.NoError(t, err)
	require.Len(t, links, 1)
	assert.Equal(t, "SENTINEL", links[0].PlatformName,
		"the platform name must come from the cached master, not from a join")
}

// A link whose platform was retired must keep rendering (FR-005). This is why
// the cached list carries retired rows and the active filter sits above it.
func TestALinkOnARetiredPlatformStillResolves(t *testing.T) {
	fc := newFakeSocialLists()
	svc, pool := cachedSocialService(t, fc)
	ctx := context.Background()

	restoreSocialPlatforms(t, pool)

	ev := testsupport.SeedEvent(t, pool, "retired-platform", "PUBLISHED")
	_, err := svc.CreateEventSocialLink(ctx, ev.ID,
		event.SocialLinkRequest{PlatformID: 2, URL: "https://instagram.com/y"}, nil)
	require.NoError(t, err)

	require.NoError(t, svc.SetSocialPlatformActive(ctx, 2, false, nil))

	// Withheld from the authoring dropdown...
	offered, err := svc.ListSocialPlatforms(ctx)
	require.NoError(t, err)
	for _, p := range offered {
		assert.NotEqual(t, int16(2), p.ID, "a retired platform must not be offered")
	}

	// ...and refused for a NEW link. This is the half of FR-005 with no other
	// guard: the cached list deliberately carries retired rows, so a membership
	// check that ignored IsActive would accept one here.
	other := testsupport.SeedEvent(t, pool, "retired-platform-other", "PUBLISHED")
	_, err = svc.CreateEventSocialLink(ctx, other.ID,
		event.SocialLinkRequest{PlatformID: 2, URL: "https://instagram.com/nope"}, nil)
	require.Error(t, err, "a retired platform must not be linkable")

	// ...but the saved link still renders.
	links, err := svc.ListEventSocialLinks(ctx, ev.ID)
	require.NoError(t, err)
	require.Len(t, links, 1)
	assert.Equal(t, "Instagram", links[0].PlatformName)
}

// The GUEST read must resolve through the cache too, not just the admin read.
// service.go calls a different method for the public detail page, and pointing
// it at the repository instead of the resolving service method leaves every
// guest footer mark nameless and icon-less — which renders as no marks at all.
func TestTheGuestEventDetailResolvesPlatformNames(t *testing.T) {
	fc := newFakeSocialLists()
	svc, pool := cachedSocialService(t, fc)
	ctx := context.Background()

	ev := testsupport.SeedEvent(t, pool, "guest-resolve", "PUBLISHED")
	_, err := svc.CreateEventSocialLink(ctx, ev.ID,
		event.SocialLinkRequest{PlatformID: 2, URL: "https://instagram.com/guest"}, nil)
	require.NoError(t, err)

	detail, err := svc.GetPublishedEventBySlug(ctx, "guest-resolve")
	require.NoError(t, err)
	require.Len(t, detail.SocialLinks, 1)
	assert.Equal(t, "Instagram", detail.SocialLinks[0].PlatformName,
		"the public detail read must carry the resolved platform name")
	assert.Equal(t, "brand:instagram", detail.SocialLinks[0].Icon,
		"and its icon, or the footer renders nothing")
}
