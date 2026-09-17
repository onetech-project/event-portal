package points_test

import (
	"context"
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
func submitConcurrently(t *testing.T, f fixture, sets [][]points.StoryProof, link string) int {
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
				points.SubmitStoryRequest{Link: link, Proofs: proofs})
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

	credited := submitConcurrently(t, f, sets, "")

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

	credited := submitConcurrently(t, f, sets, "https://instagram.com/stories/jive.expo/324")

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
