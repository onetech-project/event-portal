package points_test

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

// Spec 029 research R9: the public board's live frames.

// countingRanking is the disabled cache that counts how often the ranking is
// read, which is what the broadcaster's promise is about.
type countingRanking struct {
	noRanking
	reads int
}

func (c *countingRanking) Materialised(ctx context.Context, eventID uuid.UUID, from, to *time.Time) (bool, error) {
	c.reads++
	return c.noRanking.Materialised(ctx, eventID, from, to)
}

type boardFrame struct {
	Entries []points.PublicEntry `json:"entries"`
	Changed []string             `json:"changed"`
}

func nextFrame(t *testing.T, frames <-chan []byte) boardFrame {
	t.Helper()
	select {
	case raw := <-frames:
		var frame boardFrame
		require.NoError(t, json.Unmarshal(raw, &frame), string(raw))
		return frame
	case <-time.After(5 * time.Second):
		t.Fatal("no frame arrived")
		return boardFrame{}
	}
}

func TestOneChangeIsReadOnceForEveryViewer(t *testing.T) {
	ranking := &countingRanking{}
	f := newFixture(t, ranking).withPublishedEvent()
	f.creditAt(t, f.email, "10", at(1))

	subscriptions := make([]<-chan []byte, 0, 50)
	for range 50 {
		frames, done := f.svc.SubscribePublicBoard(f.eventID, "")
		defer done()
		subscriptions = append(subscriptions, frames)
	}
	require.Equal(t, 50, f.svc.PublicBoardSubscribers(f.eventID))

	before := ranking.reads
	f.svc.Live().Publish(f.eventID, f.email)

	for _, frames := range subscriptions {
		nextFrame(t, frames)
	}
	assert.Equal(t, 1, ranking.reads-before, "fifty viewers must cost one ranking read, not fifty")
}

func TestABurstOfChangesIsCoalescedIntoAtMostOneReadASecond(t *testing.T) {
	ranking := &countingRanking{}
	f := newFixture(t, ranking).withPublishedEvent()
	f.creditAt(t, f.email, "10", at(1))
	frames, done := f.svc.SubscribePublicBoard(f.eventID, "")
	defer done()

	before := ranking.reads
	for range 20 {
		f.svc.Live().Publish(f.eventID, fmt.Sprintf("v%d@example.com", 1))
	}
	nextFrame(t, frames)
	time.Sleep(300 * time.Millisecond)

	assert.LessOrEqual(t, ranking.reads-before, 2, "a burst must not read the ranking once per signal")
}

func TestAViewerIsToldOnlyAboutTheirOwnEntry(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	f.creditAt(t, f.email, "10", at(1))
	tokens := points.NewVisitorTokens(testVisitorSecret)
	ownID := tokens.EntryID(f.eventID, f.email)

	mine, doneMine := f.svc.SubscribePublicBoard(f.eventID, f.email)
	defer doneMine()
	anonymous, doneAnon := f.svc.SubscribePublicBoard(f.eventID, "")
	defer doneAnon()
	other, doneOther := f.svc.SubscribePublicBoard(f.eventID, "someone-else@example.com")
	defer doneOther()

	f.svc.Live().Publish(f.eventID, f.email)

	assert.Equal(t, []string{ownID}, nextFrame(t, mine).Changed)
	assert.Empty(t, nextFrame(t, anonymous).Changed, "an anonymous viewer is told about nobody")
	assert.Empty(t, nextFrame(t, other).Changed, "a viewer is never told about another participant")
}

func TestARenameOfEveryoneTellsEveryIdentifiedViewer(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()
	tokens := points.NewVisitorTokens(testVisitorSecret)

	mine, done := f.svc.SubscribePublicBoard(f.eventID, f.email)
	defer done()

	f.svc.Live().Publish(f.eventID) // a prefix re-issue names nobody

	assert.Equal(t, []string{tokens.EntryID(f.eventID, f.email)}, nextFrame(t, mine).Changed)
}

func TestTheBroadcasterStopsWhenTheLastViewerLeaves(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent()

	_, first := f.svc.SubscribePublicBoard(f.eventID, "")
	_, second := f.svc.SubscribePublicBoard(f.eventID, "")
	require.Equal(t, 2, f.svc.PublicBoardSubscribers(f.eventID))

	first()
	second()

	assert.Equal(t, 0, f.svc.PublicBoardSubscribers(f.eventID))
	assert.Eventually(t, func() bool { return f.svc.Live().Listeners(f.eventID) == 0 },
		2*time.Second, 20*time.Millisecond, "the broadcaster's hub subscription outlived its viewers")
}
