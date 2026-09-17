package points_test

import (
	"context"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
)

/*
The leaderboard as a SCREEN: a podium, a searched and paged table, and handles
(spec 027 FR-171, FR-172, FR-174).

────────────────────────────────────────────────────────────────────────────────
THESE RUN WITH NO CACHE, like the rest of ranking_test.go.

`newFixture` wires `noRanking`, so every read here takes the LEDGER path — the
authoritative one. The accelerator is an optimisation that must agree with it,
and a suite that only exercised the fast path would be testing the copy.
────────────────────────────────────────────────────────────────────────────────
*/

// board reads one page of the screen.
func (f fixture) board(t *testing.T, query string, limit, offset int) points.LeaderboardPage {
	t.Helper()
	page, err := f.svc.LeaderboardView(context.Background(), f.eventID, points.LeaderboardRequest{
		Query: query, Limit: limit, Offset: offset,
	})
	require.NoError(t, err)
	return page
}

// competitors credits n visitors with descending scores, so position n is
// predictable: the first is the highest.
func (f fixture) competitors(t *testing.T, n int) []string {
	t.Helper()
	emails := make([]string, 0, n)
	for i := range n {
		email := fmt.Sprintf("player%02d@example.com", i)
		f.creditAt(t, email, fmt.Sprintf("%d", (n-i)*10), at(1))
		emails = append(emails, email)
	}
	return emails
}

func emailsOf(standings []points.Standing) []string {
	out := make([]string, 0, len(standings))
	for _, s := range standings {
		out = append(out, s.Email)
	}
	return out
}

func TestTheTableStartsAtPositionFourAndThePodiumHoldsTheRest(t *testing.T) {
	// FR-172. The top three are on the podium and appear in the table under no
	// circumstances — so the first table row is #4, not #1.
	// Not admitted: the fixture's holder would otherwise be a participant on zero
	// (spec 029 FR-008) and stand in a ranking this test is not about.
	f := newFixture(t, &noRanking{}).notAdmitted(t)
	players := f.competitors(t, 6)

	page := f.board(t, "", 20, 0)

	require.Len(t, page.Podium, 3)
	assert.Equal(t, players[:3], emailsOf(page.Podium))
	assert.Equal(t, players[3:], emailsOf(page.Standings))
	assert.Equal(t, 4, page.Standings[0].Rank, "the table's first row is not #4")
	assert.Equal(t, int64(3), page.Matched, "Matched counts BELOW the podium")
}

func TestARankIsThePositionInTheWholeRankingNotInThePage(t *testing.T) {
	// A page's first row is not "#1". Ranks are computed over the whole window
	// before anything is paginated, so page two continues the numbering rather
	// than restarting it.
	f := newFixture(t, &noRanking{})
	f.competitors(t, 10)

	second := f.board(t, "", 3, 3)

	require.Len(t, second.Standings, 3)
	assert.Equal(t, []int{7, 8, 9}, []int{
		second.Standings[0].Rank, second.Standings[1].Rank, second.Standings[2].Rank,
	})
}

func TestASearchMatchesTheAddressAndNarrowsOnlyTheTable(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.competitors(t, 8)

	page := f.board(t, "player05", 20, 0)

	require.Len(t, page.Standings, 1)
	assert.Equal(t, "player05@example.com", page.Standings[0].Email)
	// The position it holds in the EVENT, not in the results.
	assert.Equal(t, 6, page.Standings[0].Rank)
	assert.Equal(t, int64(1), page.Matched)
	// And the podium is untouched: it answers "who is winning", which has
	// nothing to do with what was typed.
	assert.Len(t, page.Podium, 3)
}

func TestASearchMatchingOnlyThePodiumFindsNothingInTheTable(t *testing.T) {
	// FR-172, and the cost the clarification accepted explicitly: an admin
	// searching for the runner-up is told the table has no results while that
	// person is visible on the podium above. The screen's empty state is what
	// makes this readable, and it is asserted in the frontend tier.
	f := newFixture(t, &noRanking{})
	players := f.competitors(t, 6)

	page := f.board(t, "player01", 20, 0)

	assert.Empty(t, page.Standings)
	assert.Equal(t, int64(0), page.Matched)
	// Still second on the podium, which is where they actually are.
	assert.Equal(t, players[1], page.Podium[1].Email)
}

func TestASearchIsCaseInsensitive(t *testing.T) {
	f := newFixture(t, &noRanking{})
	f.competitors(t, 8)

	assert.Len(t, f.board(t, "PLAYER06", 20, 0).Standings, 1)
}

func TestAWildcardIsSearchedForLiterally(t *testing.T) {
	// ILIKE reads `%` and `_` as wildcards. An operator searching for "player_0"
	// means those characters — unescaped, `_` matches any single character and
	// the search would quietly return rows that do not contain the text typed.
	// A filter returning the WRONG rows is worse than one returning none.
	f := newFixture(t, &noRanking{})
	f.competitors(t, 8)

	assert.Empty(t, f.board(t, "player%", 20, 0).Standings,
		"a literal %% matched as a wildcard")
	assert.Empty(t, f.board(t, "player_5", 20, 0).Standings,
		"a literal _ matched as a wildcard")
	// And the control: the same needle without the metacharacter does match, so
	// the assertions above are about escaping and not about a broken search.
	assert.Len(t, f.board(t, "player05", 20, 0).Standings, 1)
}

func TestAPageIsBoundedByItsLimit(t *testing.T) {
	// Not admitted: the fixture's holder would otherwise be a participant on zero
	// (spec 029 FR-008) and stand in a ranking this test is not about.
	f := newFixture(t, &noRanking{}).notAdmitted(t)
	f.competitors(t, 12)

	page := f.board(t, "", 4, 0)

	assert.Len(t, page.Standings, 4)
	// Matched is every row BELOW the podium, not just this page — the pager
	// divides it, so a page-sized total would draw one page forever.
	assert.Equal(t, int64(9), page.Matched)
}

func TestFewerCompetitorsThanThePodiumLeaveTheTableEmpty(t *testing.T) {
	// Early in an event there are one or two scorers. The podium takes whatever
	// it has and the table is legitimately empty — not broken.
	// Not admitted: the fixture's holder would otherwise be a participant on zero
	// (spec 029 FR-008) and stand in a ranking this test is not about.
	f := newFixture(t, &noRanking{}).notAdmitted(t)
	f.competitors(t, 2)

	page := f.board(t, "", 20, 0)

	assert.Len(t, page.Podium, 2)
	assert.Empty(t, page.Standings)
	assert.Equal(t, int64(0), page.Matched, "Matched went negative below three competitors")
}

func TestAStandingCarriesTheVisitorsHandle(t *testing.T) {
	// FR-169. The screen shows a HANDLE, not an address — the whole reason
	// `attendees.username` exists. Before it, the leaderboard derived a name
	// from the email's local part, which leaks the address it was meant to
	// replace.
	//
	// Driven through a real sale so the handle comes from the attendee row the
	// booking actually created, rather than from a value this test wrote.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	page := f.board(t, "", 20, 0)

	require.Len(t, page.Podium, 1)
	assert.Equal(t, f.email, page.Podium[0].Email)
	assert.Regexp(t, `^user_\d{8}$`, page.Podium[0].Username,
		"the standing arrived with no handle")
}

func TestASearchMatchesTheHandleAndNotOnlyTheAddress(t *testing.T) {
	// FR-171 says `query` matches the username OR the email. Searching the
	// handle is the case an admin actually has: the handle is what the screen
	// shows them, so it is what they will type.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	// Three CLEARLY ahead of them, so they are in the TABLE rather than on the
	// podium — a search only ever narrows the table (FR-172).
	//
	// The figures are far above the sale's 20 points on purpose. An earlier
	// version used `competitors(t, 3)`, whose lowest scorer also lands on 20 —
	// the tie broke on time, put the visitor third, and the test then read a
	// handle off the wrong row and failed for a reason that had nothing to do
	// with searching.
	f.creditAt(t, "ahead1@example.com", "900", at(1))
	f.creditAt(t, "ahead2@example.com", "800", at(1))
	f.creditAt(t, "ahead3@example.com", "700", at(1))

	table := f.board(t, "", 20, 0)
	require.Len(t, table.Standings, 1, "the visitor is not the only row below the podium")
	require.Equal(t, f.email, table.Standings[0].Email)
	handle := table.Standings[0].Username
	require.NotEmpty(t, handle)

	found := f.board(t, handle, 20, 0)

	require.Len(t, found.Standings, 1)
	assert.Equal(t, f.email, found.Standings[0].Email)
}

func TestAStandingCarriesTheVisitorsBalance(t *testing.T) {
	// FR-223. The adjust dialog opens from a row and caps deductions against
	// this figure, so a row that arrives without it silently disables Save for
	// every visitor — a failure that looks like a broken button.
	f := newFixture(t, &noRanking{})
	_, err := f.sale(t, "25000")
	require.NoError(t, err)

	page := f.board(t, "", 20, 0)

	require.Len(t, page.Podium, 1)
	assert.True(t, page.Podium[0].Balance.IsPositive(),
		"the standing arrived with no balance")
	assert.True(t, page.Podium[0].Balance.Equal(page.Podium[0].Points),
		"with no window configured the balance and the in-window total must agree")
}

func TestTheTableListsAdmittedParticipantsAndFindsThem(t *testing.T) {
	// Clarified 2026-09-17: the staff table reads the same ranking as the venue
	// screen, so a visitor admitted on nothing is a row here too — in the
	// pager's count, and reachable by a search, which is how staff find someone
	// to credit.
	f := newFixture(t, &noRanking{})
	players := f.competitors(t, 4)
	f.seedAdmitted(t, "zed@example.com", ptrTime(at(1)))

	page := f.board(t, "", 20, 0)

	require.Equal(t, []string{players[3], "zed@example.com", f.email}, emailsOf(page.Standings),
		"a dated admission ranks before ada's undated one, both below every scorer")
	assert.Equal(t, int64(3), page.Matched)
	assert.True(t, page.Standings[1].Points.IsZero())

	found := f.board(t, "zed@", 20, 0)

	require.Len(t, found.Standings, 1)
	assert.Equal(t, "zed@example.com", found.Standings[0].Email)
	assert.Equal(t, 5, found.Standings[0].Rank, "a search reports the global position")
}
