package event

// Internal test package (`package event`, not `package event_test`): the bucket
// assembly helpers are unexported, and the one behaviour that matters most here —
// what happens to a status nobody has classified — is not reachable through the
// service without seeding a new row into the order-status master list.

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// FR-009: a status with no units gets a bucket reading zero. A surface must never
// have to tell "no expired orders" apart from "the expired bucket is missing".
func TestBuildSoldBreakdownZeroFillsEveryStatus(t *testing.T) {
	statuses := []string{"PENDING", "PAID", "CANCELLED", "EXPIRED"}

	buckets := buildSoldBreakdown(statuses, map[string]int{"PAID": 4})

	require.Len(t, buckets, 4)
	assert.Equal(t, 4, buckets[1].Units)
	for _, bucket := range buckets {
		if bucket.Status == "PAID" {
			continue
		}
		assert.Zerof(t, bucket.Units, "%s is present and zero, not absent", bucket.Status)
	}
}

// FR-010: the bucket set comes from the master list, so its order is the master
// list's order and nothing re-sorts it on the way out.
func TestBuildSoldBreakdownPreservesMasterListOrder(t *testing.T) {
	statuses := []string{"PENDING", "PAID", "CANCELLED", "EXPIRED"}

	buckets := buildSoldBreakdown(statuses, nil)

	var got []string
	for _, bucket := range buckets {
		got = append(got, bucket.Status)
	}
	assert.Equal(t, statuses, got)
}

// The reason FR-010 is enforceable rather than aspirational: a status added to the
// master list appears with its units counted and no code change. It is reported as
// NOT holding inventory, because nobody has said whether it does — the safe default
// is to make no claim about reserved seats (research R-008).
func TestBuildSoldBreakdownCountsAnUnclassifiedStatusWithoutClaimingItHoldsInventory(t *testing.T) {
	statuses := []string{"PENDING", "PAID", "CANCELLED", "EXPIRED", "REFUNDED"}

	buckets := buildSoldBreakdown(statuses, map[string]int{"REFUNDED": 6})

	require.Len(t, buckets, 5)
	refunded := buckets[4]
	assert.Equal(t, "REFUNDED", refunded.Status)
	assert.Equal(t, 6, refunded.Units, "its units are counted, so the buckets still sum to the total")
	assert.False(t, refunded.HoldsInventory, "an unclassified status makes no claim on remaining quota")
}

// FR-011 stated directly against the helper: nothing is dropped on the way from
// the sparse per-status counts to the rendered bucket set.
func TestBuildSoldBreakdownPreservesTheTotal(t *testing.T) {
	statuses := []string{"PENDING", "PAID", "CANCELLED", "EXPIRED"}
	counts := map[string]int{"PENDING": 3, "PAID": 2, "CANCELLED": 7, "EXPIRED": 5}

	buckets := buildSoldBreakdown(statuses, counts)

	total := 0
	for _, bucket := range buckets {
		total += bucket.Units
	}
	assert.Equal(t, 17, total)
}

// The classification mirrors the quota contract: checkout decrements at PENDING and
// settlement keeps the seats, while cancel/expire hand them back.
func TestStatusHoldsInventoryMirrorsTheQuotaContract(t *testing.T) {
	assert.True(t, statusHoldsInventory("PENDING"))
	assert.True(t, statusHoldsInventory("PAID"))
	assert.False(t, statusHoldsInventory("CANCELLED"))
	assert.False(t, statusHoldsInventory("EXPIRED"))
	assert.False(t, statusHoldsInventory(""))
}

// An empty master list must not panic or invent buckets. It only happens if the
// order domain is absent (the service allows a nil OrderChecker), and the honest
// answer there is an empty breakdown rather than a fabricated one.
func TestBuildSoldBreakdownWithNoStatusesReturnsNoBuckets(t *testing.T) {
	assert.Empty(t, buildSoldBreakdown(nil, map[string]int{"PAID": 3}))
}
