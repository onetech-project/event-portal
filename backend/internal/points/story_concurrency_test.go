package points_test

import (
	"context"
	"fmt"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

// The two bounds on an unverified point source, under concurrency (spec 029
// FR-058, FR-062, research R12).
//
// ─────────────────────────────────────────────────────────────────────────────
// A CAP THAT CAN BE RACED IS NOT A CAP (Constitution Principle XII).
//
// Nothing checks whether the story exists, so the daily allowance and the
// one-claim-per-story rule are the whole of what stops one visitor minting
// points at will. Both are enforced by the DATABASE — a conditional upsert and
// a unique index — and these are the tests that would fail if either were
// replaced by a read followed by a write, which is exactly the shape a later
// "simplification" reaches for.
// ─────────────────────────────────────────────────────────────────────────────

// submitConcurrently fires one submission per pre-minted proof set, all at once,
// and returns how many were credited.
// ONE LINK PER SET, not one for all of them: the link is required (FR-045), so
// whether the claims name the SAME story is now a property each caller has to
// choose. The allowance test wants ten different stories; the duplicate test
// wants one story twice. A single shared argument could only express the second.
func submitConcurrently(t *testing.T, f fixture, sets [][]points.StoryProof, links []string) int {
	t.Helper()
	var start sync.WaitGroup
	var done sync.WaitGroup
	start.Add(1)

	credited := make([]bool, len(sets))
	for i, proofs := range sets {
		done.Add(1)
		go func(i int, proofs []points.StoryProof) {
			defer done.Done()
			start.Wait()
			_, err := f.svc.SubmitStory(context.Background(), f.eventID, f.email,
				points.SubmitStoryRequest{Link: links[i], Proofs: proofs})
			credited[i] = err == nil
		}(i, proofs)
	}

	start.Done()
	done.Wait()

	n := 0
	for _, ok := range credited {
		if ok {
			n++
		}
	}
	return n
}

func (f fixture) mintSets(t *testing.T, n int) [][]points.StoryProof {
	t.Helper()
	sets := make([][]points.StoryProof, 0, n)
	for range n {
		sets = append(sets, proofsOf(f.mintProofs(t, f.email)))
	}
	return sets
}

func TestTenSimultaneousClaimsAgainstOneRemainingAllowanceCreditOne(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 1)
	sets := f.mintSets(t, 10)
	// TEN DIFFERENT STORIES, so what refuses the other nine is the ALLOWANCE.
	// Ten claims naming one story would be refused by the unique index whatever
	// the allowance said, and this test would pass while proving nothing.
	links := make([]string, len(sets))
	for i := range links {
		links[i] = fmt.Sprintf("https://instagram.com/stories/manjo.expo/rush-%d", i)
	}

	credited := submitConcurrently(t, f, sets, links)

	assert.Equal(t, 1, credited, "the daily allowance admitted more than one claim at once")
	assert.Equal(t, 1, f.storyEntries(t))
	assert.Equal(t, 1, f.allowanceUsed(t))
}

func TestTwoSimultaneousClaimsOfOneStoryCreditOne(t *testing.T) {
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	// A limit high enough that the ALLOWANCE cannot be what refuses the second:
	// this test is about the link.
	f.storySettings(t, "100", 5)
	sets := f.mintSets(t, 2)

	one := "https://instagram.com/stories/manjo.expo/324"
	credited := submitConcurrently(t, f, sets, []string{one, one})

	assert.Equal(t, 1, credited, "one story was claimed twice")
	assert.Equal(t, 1, f.storyEntries(t))
	// And the refused one gave its allowance back (FR-059).
	assert.Equal(t, 1, f.allowanceUsed(t))
}

func TestTwoSimultaneousClaimsOfDifferentStoriesAreBothCredited(t *testing.T) {
	// The other direction: the refusals above must be the RULES biting, not the
	// transaction refusing anything concurrent.
	f := newFixture(t, &noRanking{}).withPublishedEvent().withStore(t, false)
	f.storySettings(t, "100", 5)
	sets := f.mintSets(t, 2)

	var wg sync.WaitGroup
	results := make([]error, 2)
	for i := range sets {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			_, err := f.svc.SubmitStory(context.Background(), f.eventID, f.email,
				points.SubmitStoryRequest{
					Link:   []string{"https://instagram.com/stories/a/1", "https://instagram.com/stories/b/2"}[i],
					Proofs: sets[i],
				})
			results[i] = err
		}(i)
	}
	wg.Wait()

	require.NoError(t, results[0])
	require.NoError(t, results[1])
	assert.Equal(t, 2, f.storyEntries(t))
}
