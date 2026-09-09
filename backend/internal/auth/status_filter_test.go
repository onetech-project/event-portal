package auth

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

/*
The `?status` filter on the tenant list (spec 027 FR-183).

In-package because `bindStatus` is unexported and its whole job is a THREE-state
decision that a return type of `bool` could not express — which is the defect
these guard against rather than the parsing.
*/

func TestNoStatusFilterMeansALL(t *testing.T) {
	// The default an admin lands on. A `bool` here would zero-value to false and
	// silently read as "inactive only", hiding every active tenant on a screen
	// nobody had filtered.
	for _, raw := range []string{"", "   "} {
		assert.Nil(t, bindStatus(raw), "bindStatus(%q) should mean no filter", raw)
	}
}

func TestStatusFilterReadsBothDirections(t *testing.T) {
	active := bindStatus("active")
	require.NotNil(t, active, "\"active\" produced no filter")
	assert.True(t, *active)

	inactive := bindStatus("inactive")
	require.NotNil(t, inactive, "\"inactive\" produced no filter")
	assert.False(t, *inactive,
		"\"inactive\" must filter to inactive, not fall through to no filter")
}

func TestStatusFilterIsCaseAndSpaceInsensitive(t *testing.T) {
	// It arrives from an address a person can edit or share.
	for _, raw := range []string{"Active", "ACTIVE", " active "} {
		got := bindStatus(raw)
		require.NotNil(t, got, "bindStatus(%q) produced no filter", raw)
		assert.True(t, *got)
	}
}

func TestAnUnrecognisedStatusIsIGNORED(t *testing.T) {
	/*
		Ignored, not refused. A filter is a VIEW, not a command: answering
		`?status=nonsense` with an error turns a mistyped or stale bookmark into a
		broken page rather than an unfiltered one. The list an admin sees is still
		correct, just wider than they asked for.
	*/
	for _, raw := range []string{"nonsense", "true", "1", "enabled", "deleted"} {
		assert.Nil(t, bindStatus(raw),
			"bindStatus(%q) invented a filter from an unrecognised value", raw)
	}
}
