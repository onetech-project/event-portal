package cache

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The per-event admin and by-id surfaces. Each is a distinct family over the
// same event scope, which is exactly the arrangement that makes one invalidation
// orphan all of them at once — and it only works if no two of them build the
// same key.

func TestPerEventKeysAreDistinctPerFamilyAndShareOneGeneration(t *testing.T) {
	eventID := uuid.MustParse("11111111-1111-1111-1111-111111111111")

	keys := map[string]Key{
		"tickets public":  TicketTypesPublicKey(eventID),
		"tickets admin":   TicketTypesAdminKey(eventID),
		"packages public": PackagesPublicKey(eventID),
		"packages admin":  PackagesAdminKey(eventID),
		"packages by id":  PackagesByEventKey(eventID),
	}

	seen := map[string]string{}
	generation := Event(eventID).GenerationKey()
	for label, k := range keys {
		prefix := k.EntryPrefix()
		if other, clash := seen[prefix]; clash {
			t.Fatalf("%s and %s build the same entry prefix %q", label, other, prefix)
		}
		seen[prefix] = label

		assert.Equal(t, ScopeKindEvent, k.Scope.Kind, "%s is an event-scoped surface", label)
		assert.Equal(t, eventID, k.Scope.ID)
		assert.Equal(t, generation, k.GenerationKey(),
			"%s derives from the event's counter, so one bump orphans them all", label)
		assert.Contains(t, prefix, eventID.String(),
			"%s carries the event id, so another event's entries cannot collide", label)
	}
}

// Each of these is a different event's list, so a write to one event must not be
// able to serve or orphan another's.
func TestPerEventKeysSeparateEvents(t *testing.T) {
	first, second := uuid.New(), uuid.New()

	for _, build := range []func(uuid.UUID) Key{TicketTypesAdminKey, PackagesAdminKey, PackagesByEventKey} {
		assert.NotEqual(t, build(first).EntryPrefix(), build(second).EntryPrefix())
		assert.NotEqual(t, build(first).GenerationKey(), build(second).GenerationKey())
	}
}

// One bump of the event scope orphans every one of these families at once. That
// is the property the shared generation counter buys, asserted end to end rather
// than from the key grammar alone.
func TestOneEventBumpOrphansEveryPerEventFamily(t *testing.T) {
	c, _ := newTestCache(t)
	ctx := context.Background()
	eventID := uuid.New()

	keys := []Key{
		TicketTypesAdminKey(eventID),
		PackagesAdminKey(eventID),
		PackagesByEventKey(eventID),
	}
	for _, k := range keys {
		require.NoError(t, c.Set(ctx, k, []byte(`["cached"]`)))
		_, hit, err := c.Get(ctx, k)
		require.NoError(t, err)
		require.True(t, hit)
	}

	require.NoError(t, c.Invalidate(ctx, Event(eventID)))

	for _, k := range keys {
		_, hit, err := c.Get(ctx, k)
		require.NoError(t, err)
		assert.False(t, hit, "%s survived the bump", k.EntryPrefix())
	}
}

// --- NoOp -------------------------------------------------------------------

// NoOp is what gets wired when the kill switch is off (FR-021). Every method
// must succeed and cache nothing, so the substitution reproduces the pre-cache
// execution path rather than introducing a new failure mode.
func TestNoOpCachesNothingAndNeverFails(t *testing.T) {
	var c Lists = NoOp{}
	ctx := context.Background()
	k := TicketTypesAdminKey(uuid.New())

	require.NoError(t, c.Set(ctx, k, []byte(`["written"]`)))

	value, hit, err := c.Get(ctx, k)
	require.NoError(t, err)
	assert.False(t, hit, "what NoOp accepted, NoOp does not return")
	assert.Nil(t, value)

	require.NoError(t, c.Invalidate(ctx, Event(uuid.New()), Master()))

	flushed, err := c.FlushAll(ctx)
	require.NoError(t, err)
	assert.Equal(t, int64(0), flushed)

	require.NoError(t, c.Ping(ctx), "healthz must not fail because caching is off")

	assert.False(t, c.Enabled(), "Through skips miss-collapsing on the strength of this")
	assert.True(t, c.Trusted(), "there is nothing to distrust")
}

// A cancelled context changes nothing: NoOp issues no command that could observe
// it, so callers get the same answers a disabled cache always gives.
func TestNoOpIgnoresACancelledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	c := NoOp{}
	_, hit, err := c.Get(ctx, EventsAdminKey(nil, nil, firstPage))
	require.NoError(t, err)
	assert.False(t, hit)
	require.NoError(t, c.Set(ctx, EventsAdminKey(nil, nil, firstPage), []byte(`[]`)))
	require.NoError(t, c.Invalidate(ctx, Events()))
	require.NoError(t, c.Ping(ctx))
}

// --- Redis.Ping -------------------------------------------------------------

// Ping backs /healthz. A reachable store answers, an unreachable one reports the
// failure rather than hanging the health response.
func TestRedisPingReportsReachability(t *testing.T) {
	c, srv := newTestCache(t)
	ctx := context.Background()

	require.NoError(t, c.Ping(ctx))

	srv.Close()
	assert.Error(t, c.Ping(ctx), "/healthz must learn the store is gone")
}
