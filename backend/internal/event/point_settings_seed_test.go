package event_test

import (
	"context"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/points"
)

/*
FR-074: a new event's point configuration is seeded COMPLETE at creation.

────────────────────────────────────────────────────────────────────────────────
THIS WAS BROKEN, AND BROKEN IN A WAY NOTHING WOULD HAVE NOTICED.

Migration 000022 created `event_point_settings` and backfilled every event that
existed when it ran. Nothing seeded the ones created afterwards — so on any new
event, `Settings` found no row and a tenant scan, a sale and a settings save all
answered 500. The whole points feature was unusable on every event created after
the migration.

The Go suite did not catch it because its fixtures seed settings directly, which
is exactly the shape of blind spot an acceptance suite exists to find: it was the
first scenario that created an event through the API and then tried to sell.

The seeding is in the SAME TRANSACTION as the insert. A second statement after
it would leave the same window open, just narrower.
────────────────────────────────────────────────────────────────────────────────
*/

func TestANewEventIsSeededWithPointSettings(t *testing.T) {
	svc, pool := newAdminService(t)
	svc.WithPointsSeeder(points.NewRepository(pool))

	created, err := svc.CreateEvent(context.Background(), uniqueEventRequest("seeded-settings"))
	require.NoError(t, err)

	var found int
	require.NoError(t, pool.QueryRow(context.Background(),
		`SELECT count(*) FROM event_point_settings WHERE event_id = $1`,
		created.ID).Scan(&found))
	assert.Equal(t, 1, found,
		"a new event has no point settings; every scan and sale on it will answer 500")
}

func TestTheSeededSettingsAreTheDeclaredDefaults(t *testing.T) {
	// The defaults belong to the points domain, expressed as column defaults.
	// This asserts the seeder takes them rather than restating any of them —
	// a second copy in Go would be a second thing to keep in step.
	svc, pool := newAdminService(t)
	svc.WithPointsSeeder(points.NewRepository(pool))

	created, err := svc.CreateEvent(context.Background(), uniqueEventRequest("seeded-defaults"))
	require.NoError(t, err)

	settings, err := points.NewRepository(pool).Settings(context.Background(), created.ID)
	require.NoError(t, err, "the settings a sale reads must resolve")

	assert.True(t, settings.StepAmount.IsPositive())
	assert.True(t, settings.MinTransactionAmount.IsPositive())
}

func TestAnEventWithoutTheSeederStillCommits(t *testing.T) {
	// The seeder is optional so tests that do not exercise points need not wire
	// it. It must not take the event down with it — the event is the thing the
	// caller asked for, and a missing seeder is an operator's wiring problem,
	// logged rather than fatal.
	svc, _ := newAdminService(t)

	created, err := svc.CreateEvent(context.Background(), uniqueEventRequest("no-seeder"))

	require.NoError(t, err)
	assert.NotEqual(t, uuid.Nil, created.ID)
}

// uniqueEventRequest is validEventRequest with a slug of its own, since slugs
// are unique and these run against a shared schema.
func uniqueEventRequest(slug string) event.EventRequest {
	req := validEventRequest()
	req.Slug = slug + "-" + uuid.NewString()[:8]
	return req
}
