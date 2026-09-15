package auth_test

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/testsupport"
)

/*
The Attendance Overview's Scanner filter options (spec 027 FR-268, research
Decision 25).

────────────────────────────────────────────────────────────────────────────────
TWO ROLES, ONE OF THEM EVENT-SCOPED AND ONE OF THEM NOT.

The set is "who could appear in this event's Scanner column": its Gate Keepers,
and every Super Admin — because a Super Admin admits tickets from their own
console, across every event.

That is why this is not `ListStaff` with a role filter. An event-scoped staff
query matches on `ur.event_id`, and a Super Admin's assignment is GLOBAL with a
NULL event_id, so it excludes them by construction. The cross-event staff route
that WOULD return both is granted to the Super Admin alone, and granting it to an
event Admin to populate their own filter would hand a single-event operator a
roster of every account in the system.
────────────────────────────────────────────────────────────────────────────────
*/

// scannerOptionNames flattens a page to the names it offers.
func scannerOptionNames(options []auth.ScannerOption) []string {
	out := make([]string, 0, len(options))
	for _, o := range options {
		out = append(out, o.Name)
	}
	return out
}

// seedRole puts one account on one role, with an optional event.
func seedRole(t *testing.T, l lifecycle, name string, roleID int16, scope string, eventID *uuid.UUID) uuid.UUID {
	t.Helper()
	return testsupport.SeedStaffUser(t, l.pool,
		name+"-"+uuid.NewString()[:8], hashed(t), roleID, scope, eventID)
}

func TestScannerOptionsOfferEveryoneOnTheEventPlusSuperAdmins(t *testing.T) {
	l := newLifecycle(t)

	// The fixture's `author` is ALREADY a Super Admin, seeded by newLifecycle.
	seedRole(t, l, "keeper-here", auth.RoleGateKeeper, "EVENT", &l.eventID)
	seedRole(t, l, "an-admin", auth.RoleAdmin, "EVENT", &l.eventID)
	seedRole(t, l, "keeper-elsewhere", auth.RoleGateKeeper, "EVENT", &l.other)

	options, _, err := l.svc.ListScannerOptions(context.Background(), &l.eventID, wholeRoster)
	require.NoError(t, err)

	joined := strings.Join(scannerOptionNames(options), " ")
	assert.Contains(t, joined, "keeper-here")
	// NOT FILTERED BY ROLE (simplified 2026-09-14). This asserted the opposite
	// twice — first that only gate keepers appeared, then gate keepers and
	// admins. Predicting who CAN admit is the fragile part; "staff on this
	// event" cannot go out of date when a role gains a route.
	assert.Contains(t, joined, "an-admin")
	// The super admin belongs to no event and therefore to every list.
	assert.Contains(t, joined, "author-")

	// THE EVENT STILL NARROWS. Someone bound to another event could not have
	// admitted a ticket here, whatever their role.
	assert.NotContains(t, joined, "keeper-elsewhere")
}

func TestScannerOptionsWithNoEventSpanEveryEvent(t *testing.T) {
	/*
		THE EVENT NARROWS; IT DOES NOT GATE (decided 2026-09-14).

		An earlier draft REQUIRED an event and refused without one, reasoning that
		the Scanner column names who admitted on a single event. But a Super Admin
		arriving on an unfiltered list has chosen no event yet, and a filter that
		will not open until another filter is set reads as broken.

		So with no event this spans every one of them, matching the rest of that
		workspace where an absent filter means "all".
	*/
	l := newLifecycle(t)
	seedRole(t, l, "keeper-here", auth.RoleGateKeeper, "EVENT", &l.eventID)
	seedRole(t, l, "keeper-elsewhere", auth.RoleGateKeeper, "EVENT", &l.other)

	options, _, err := l.svc.ListScannerOptions(context.Background(), nil, wholeRoster)
	require.NoError(t, err)

	joined := strings.Join(scannerOptionNames(options), " ")
	assert.Contains(t, joined, "keeper-here")
	assert.Contains(t, joined, "keeper-elsewhere", "no event means every event")
	assert.Contains(t, joined, "author-", "and the super admin, who belongs to none")
}

func TestScannerOptionsIncludeAKeeperWhoHasNeverScanned(t *testing.T) {
	/*
		FR-268's whole point, and the alternative that was declined on 2026-09-14.

		Deriving the options from the tickets already admitted would hide exactly
		the person an operator is checking on — "has Budi scanned anyone yet?" is
		a question the filter must be able to answer with an empty list rather
		than by omitting Budi.

		This fixture admits NOTHING, so every option here is someone who has
		never scanned.
	*/
	l := newLifecycle(t)
	seedRole(t, l, "never-scanned", auth.RoleGateKeeper, "EVENT", &l.eventID)

	options, _, err := l.svc.ListScannerOptions(context.Background(), &l.eventID, wholeRoster)
	require.NoError(t, err)

	assert.Contains(t, strings.Join(scannerOptionNames(options), " "), "never-scanned")
}

func TestScannerOptionsKeepADeactivatedKeeper(t *testing.T) {
	// A deactivated keeper who admitted tickets last week still has rows on the
	// list, and dropping them from the options would make those rows
	// unfilterable. FR-192 retires an account; it does not erase what it did.
	l := newLifecycle(t)
	keeper := seedRole(t, l, "retired-keeper", auth.RoleGateKeeper, "EVENT", &l.eventID)

	_, err := l.pool.Exec(context.Background(),
		`UPDATE users SET is_active = false WHERE id = $1`, keeper)
	require.NoError(t, err)

	options, _, err := l.svc.ListScannerOptions(context.Background(), &l.eventID, wholeRoster)
	require.NoError(t, err)

	assert.Contains(t, strings.Join(scannerOptionNames(options), " "), "retired-keeper")
}

func TestScannerOptionsDropADeletedKeeper(t *testing.T) {
	// Deactivated is not deleted. A soft-deleted account is gone from every
	// roster (FR-192), and an option naming one would offer a person no row can
	// reference.
	l := newLifecycle(t)
	keeper := seedRole(t, l, "deleted-keeper", auth.RoleGateKeeper, "EVENT", &l.eventID)

	_, err := l.pool.Exec(context.Background(),
		`UPDATE users SET deleted_at = now() WHERE id = $1`, keeper)
	require.NoError(t, err)

	options, _, err := l.svc.ListScannerOptions(context.Background(), &l.eventID, wholeRoster)
	require.NoError(t, err)

	assert.NotContains(t, strings.Join(scannerOptionNames(options), " "), "deleted-keeper")
}

func TestScannerOptionsAreSearchedByName(t *testing.T) {
	l := newLifecycle(t)
	seedRole(t, l, "findme", auth.RoleGateKeeper, "EVENT", &l.eventID)
	seedRole(t, l, "someone-else", auth.RoleGateKeeper, "EVENT", &l.eventID)

	options, matched, err := l.svc.ListScannerOptions(context.Background(), &l.eventID,
		auth.ListQuery{Query: "findme", Limit: 100})
	require.NoError(t, err)

	require.Len(t, options, 1)
	assert.Contains(t, options[0].Name, "findme")
	assert.EqualValues(t, 1, matched, "the total must narrow with the rows, or the pager lies")
}
