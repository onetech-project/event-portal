package points_test

import (
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

/*
The live hub (spec 027 FR-176).

Pure in-memory, so these are the one set of points tests that need no database.
What they guard is concurrency behaviour, which is exactly what a reader cannot
verify by looking: that a publish never blocks, that a dropped signal costs
nothing, and that a stream which goes away leaves nothing behind.
*/

// waitFor reports whether a signal arrived, without hanging a failing test for
// the package timeout.
func waitFor(t *testing.T, ch <-chan struct{}) bool {
	t.Helper()
	select {
	case <-ch:
		return true
	case <-time.After(2 * time.Second):
		return false
	}
}

func TestASubscriberIsWokenByAPublish(t *testing.T) {
	hub := points.NewLiveHub()
	event := uuid.New()
	ch, done := hub.Subscribe(event)
	defer done()

	hub.Publish(event)

	assert.True(t, waitFor(t, ch), "the subscriber was never woken")
}

func TestAPublishReachesEverySubscriberOnThatEvent(t *testing.T) {
	// Two admins watching one leaderboard both see the movement. A hub that
	// woke only the first would look correct to whoever tested it alone.
	hub := points.NewLiveHub()
	event := uuid.New()
	first, doneFirst := hub.Subscribe(event)
	second, doneSecond := hub.Subscribe(event)
	defer doneFirst()
	defer doneSecond()

	hub.Publish(event)

	assert.True(t, waitFor(t, first))
	assert.True(t, waitFor(t, second))
}

func TestAnotherEventsSubscribersAreNotWoken(t *testing.T) {
	// The signal is event-scoped. Waking everybody would leak the fact that
	// something happened at an event this admin has no business knowing about,
	// and would re-query every open leaderboard on every sale anywhere.
	hub := points.NewLiveHub()
	mine, done := hub.Subscribe(uuid.New())
	defer done()

	hub.Publish(uuid.New())

	select {
	case <-mine:
		t.Fatal("a publish on another event woke this subscriber")
	case <-time.After(100 * time.Millisecond):
	}
}

func TestPublishDoesNotBlockOnASubscriberThatIsNotReading(t *testing.T) {
	/*
		THE ONE THAT MATTERS.

		Publish runs after a sale commits. A blocking send would put a cashier's
		next transaction behind a browser on a train — the same failure mode
		Principle IV's "no network call inside a transaction" rule exists to
		prevent.

		The subscriber below never drains, so its depth-1 buffer fills on the
		first publish and every later one must be dropped rather than waited on.
	*/
	hub := points.NewLiveHub()
	event := uuid.New()
	_, done := hub.Subscribe(event)
	defer done()

	finished := make(chan struct{})
	go func() {
		for range 100 {
			hub.Publish(event)
		}
		close(finished)
	}()

	select {
	case <-finished:
	case <-time.After(2 * time.Second):
		t.Fatal("Publish blocked on a subscriber that was not reading")
	}
}

func TestADroppedSignalStillLeavesOnePending(t *testing.T) {
	// Dropping is correct BECAUSE the pending signal produces the same re-read.
	// If a drop could empty the buffer, a stream could miss a movement entirely.
	hub := points.NewLiveHub()
	event := uuid.New()
	ch, done := hub.Subscribe(event)
	defer done()

	for range 5 {
		hub.Publish(event)
	}

	assert.True(t, waitFor(t, ch), "five publishes left nothing to read")
}

func TestUnsubscribingRemovesTheStream(t *testing.T) {
	// A stream that goes away without unsubscribing would be written to for the
	// life of the process. The count is how that leak becomes visible.
	hub := points.NewLiveHub()
	event := uuid.New()

	_, done := hub.Subscribe(event)
	require.Equal(t, 1, hub.Listeners(event))

	done()

	assert.Equal(t, 0, hub.Listeners(event))
}

func TestConcurrentSubscribersAndPublishesDoNotRace(t *testing.T) {
	// Run under -race, which the suite does. The map is touched from the
	// request path (subscribe/unsubscribe) and from every committing write
	// (publish), so it is genuinely concurrent rather than theoretically so.
	hub := points.NewLiveHub()
	event := uuid.New()

	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ch, done := hub.Subscribe(event)
			defer done()
			hub.Publish(event)
			select {
			case <-ch:
			case <-time.After(time.Second):
			}
		}()
	}
	wg.Wait()

	assert.Equal(t, 0, hub.Listeners(event), "subscribers leaked")
}

/*
The signal is wired to the WRITE PATHS, and only to durable ones.

The tests above prove the hub behaves; these prove it is actually connected —
which is the half that silently rots. A hub nobody publishes to passes every
concurrency test and streams nothing.
*/

func TestASaleWakesTheEventsStreams(t *testing.T) {
	f := newFixture(t, &noRanking{})
	ch, done := f.svc.Live().Subscribe(f.eventID)
	defer done()

	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	assert.True(t, waitFor(t, ch), "a committed sale woke no stream")
}

func TestAnAwardWakesTheEventsStreams(t *testing.T) {
	// The booth path registers its own hook. Sharing the sale's would be one
	// line fewer and would leave every booth award invisible to a live screen.
	f := newFixture(t, &noRanking{})
	ch, done := f.svc.Live().Subscribe(f.eventID)
	defer done()

	var booth uuid.UUID
	require.NoError(t, f.pool.QueryRow(t.Context(), `
		INSERT INTO booths (event_id, name, code) VALUES ($1, 'Ring Toss', $2) RETURNING id`,
		f.eventID, "booth-"+uuid.NewString()[:8]).Scan(&booth))

	_, err := f.award(t, booth)
	require.NoError(t, err)

	assert.True(t, waitFor(t, ch), "a committed award woke no stream")
}

func TestARefusedSaleWakesNobody(t *testing.T) {
	/*
		THE GUARANTEE THAT MAKES THE STREAM TRUSTWORTHY.

		`announce` runs inside db.AfterCommit, which does NOT run on rollback. A
		signal fired from inside the transaction would wake every browser on a
		write that never landed, and they would all re-read and find nothing —
		a leaderboard that flickers for no reason anybody can trace.

		Driven with a BOGUS PROOF ID, which fails inside `ConsumeProofs` and rolls
		the whole sale back.

		WHAT THIS TEST DOES NOT CATCH, stated so nobody trusts it further than it
		goes: moving `announce` out of `db.AfterCommit` and calling it bare
		leaves this green. The announce point sits near the END of the
		transaction closure, and every refusal available to a test returns
		before reaching it — so the mutated line never runs on a refused path
		either. The test below is the one that catches that.
	*/
	f := newFixture(t, &noRanking{})
	ch, done := f.svc.Live().Subscribe(f.eventID)
	defer done()

	_, err := f.sale(t, "25000", uuid.New())
	require.Error(t, err, "an unknown proof id did not roll the sale back")
	// And nothing landed, which is what makes it a rollback rather than a late
	// refusal after a partial write.
	require.Equal(t, 0, f.count(t, "visitor_point_ledger"))

	select {
	case <-ch:
		t.Fatal("a refused sale woke a stream")
	case <-time.After(200 * time.Millisecond):
	}
}

func TestAnotherEventsSaleWakesNobodyHere(t *testing.T) {
	// Event-scoped end to end, not just in the hub: the publish has to carry
	// the right id for the scoping to mean anything.
	f := newFixture(t, &noRanking{})
	ch, done := f.svc.Live().Subscribe(uuid.New())
	defer done()

	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	select {
	case <-ch:
		t.Fatal("a sale on another event woke this stream")
	case <-time.After(200 * time.Millisecond):
	}
}

/*
WHAT IS *NOT* TESTED HERE, AND WHY — stated rather than papered over.

`announce` must run through `db.AfterCommit` rather than bare inside the
transaction. No black-box test in this package can tell the two apart:

  - The rollback tests above cannot. The announce point sits near the END of the
    transaction closure, so every refusal a test can trigger returns before it,
    and the mutated line never runs on a refused path either.

  - A visibility race cannot either. It was tried: subscribe, then on the wake-up
    read the ledger from another connection and assert the row is there. Called
    inside the transaction the commit still lands in microseconds while the
    goroutine's round trip takes milliseconds, so the reader sees the committed
    row either way. That test passed under the mutation, which makes it a test
    that cannot fail for the reason it claims — worse than none — so it was
    deleted rather than kept.

The MECHANISM is proven, in `pkg/cache/safety_test.go`: AfterCommit runs only on
commit, never while the transaction is open, and never on rollback. What is
unproven is only that these two call sites use it, which a reader can see in
four lines of `service.go` and `ledger.go` and a reviewer should check there.
*/

// Spec 029 research R9: a change-aware subscription learns WHO moved, and
// coalescing several publishes into one wake-up loses none of them.
func TestAChangeSubscriptionCollectsEveryEmailAcrossCoalescedPublishes(t *testing.T) {
	hub := points.NewLiveHub()
	event := uuid.New()
	changes := hub.SubscribeChanges(event)
	defer changes.Close()

	hub.Publish(event, "ada@example.com")
	hub.Publish(event, "bob@example.com")
	hub.Publish(event, "ada@example.com")

	require.True(t, waitFor(t, changes.C()))
	emails, all := changes.Drain()
	assert.ElementsMatch(t, []string{"ada@example.com", "bob@example.com"}, emails)
	assert.False(t, all)

	again, allAgain := changes.Drain()
	assert.Empty(t, again, "a drain must reset what it returned")
	assert.False(t, allAgain)
}

func TestAPublishNamingNobodyMarksEveryEntryChanged(t *testing.T) {
	hub := points.NewLiveHub()
	event := uuid.New()
	changes := hub.SubscribeChanges(event)
	defer changes.Close()

	hub.Publish(event)

	require.True(t, waitFor(t, changes.C()))
	_, all := changes.Drain()
	assert.True(t, all, "a prefix re-issue renames everyone, so every viewer must re-read")
}

func TestAPlainSubscriberIsStillWokenByAChangePublish(t *testing.T) {
	hub := points.NewLiveHub()
	event := uuid.New()
	ch, done := hub.Subscribe(event)
	defer done()
	changes := hub.SubscribeChanges(event)
	defer changes.Close()

	hub.Publish(event, "ada@example.com")

	assert.True(t, waitFor(t, ch))
	assert.True(t, waitFor(t, changes.C()))
	assert.Equal(t, 2, hub.Listeners(event))
}
