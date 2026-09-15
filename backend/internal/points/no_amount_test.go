package points_test

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

/*
FR-090, as revised 2026-09-02: the transaction amount is STORED on
`tenant_transactions`, and must not escape it.

Two things are guarded, and they used to be one:

  1. It reaches no log, metric or trace. UNCHANGED from the original rule, and
     the reason it survived the revision: a column is access-controlled,
     auditable and deletable, while a log line is copied to wherever logs ship
     and read by anyone with a dashboard.
  2. It reaches no API response. This one is NEW as a test, because it is newly
     load-bearing. It used to be free — there was no column, so nothing could
     select one. Now it is held only by the DTOs not carrying a field, which a
     single widened struct would undo.

────────────────────────────────────────────────────────────────────────────────
WHY THESE ARE TESTS AND NOT A CODE REVIEW.

Both are one-line mistakes that compile, pass every other test, and are invisible
in review precisely because adding context to a log or a field to a response is
the sort of change nobody looks twice at.
────────────────────────────────────────────────────────────────────────────────
*/

// distinctiveAmount is chosen so a substring match cannot hit anything else —
// not a timestamp, not a uuid, not a points figure. It is also above the seeded
// minimum, so the sale actually completes.
const distinctiveAmount = "987654"

func TestNoAmountReachesTheDomainsLogs(t *testing.T) {
	var emitted bytes.Buffer
	f := newFixtureLogging(t, &emitted)

	result, err := f.sale(t, distinctiveAmount)
	require.NoError(t, err)
	// 987654 / 10000 = 98 whole steps, at 10 points each.
	require.True(t, result.PointsAwarded.Equal(decimal.RequireFromString("980")))

	assert.NotContains(t, emitted.String(), distinctiveAmount,
		"the transaction amount reached a log; FR-090 is a storage AND an emission rule")
}

func TestNoAmountReachesTheLogsWhenTheCacheFails(t *testing.T) {
	// The failure path is where a figure is most likely to be added later — a
	// warning about a sale is exactly the place someone reaches for context.
	var emitted bytes.Buffer
	f := newFixtureLoggingWith(t, &emitted, brokenRanking{})

	_, err := f.sale(t, distinctiveAmount)
	require.NoError(t, err, "a broken cache must not refuse a sale (FR-137)")

	require.Contains(t, emitted.String(), "cached total not updated",
		"the warning must actually have been emitted, or this proves nothing")
	assert.NotContains(t, emitted.String(), distinctiveAmount)
}

func TestNoAmountReachesTheLogsWhenTheSaleIsRefused(t *testing.T) {
	// The refusal that remains is a malformed amount (FR-080, revised) — the
	// configured minimum this used to drive is withdrawn (FR-068).
	//
	// The GUARANTEE is unchanged and is the reason this test survives the
	// rewrite: whatever a refusal says, the submitted figure must not appear in
	// it or in a log line. That half of Principle XI has never been weakened.
	var emitted bytes.Buffer
	f := newFixtureLogging(t, &emitted)

	_, err := f.sale(t, "-5000")
	require.Error(t, err)

	assert.NotContains(t, emitted.String(), "5000")
	assert.NotContains(t, err.Error(), "5000",
		"the refusal must state the rule, never what was submitted")
}

func TestNoEmitterInThisDomainNamesAnAmount(t *testing.T) {
	// The structural half, and it catches what a behavioural test cannot: a
	// figure emitted on a path this suite does not drive.
	//
	// It looks for the KEY, not the value — a log attribute called "amount" is
	// the shape the mistake takes, and there is no legitimate reason for one in
	// this domain.
	root, err := filepath.Abs(".")
	require.NoError(t, err)

	var offenders []string
	require.NoError(t, filepath.Walk(root, func(path string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() || !strings.HasSuffix(path, ".go") ||
			strings.HasSuffix(path, "_test.go") {
			return err
		}
		body, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for _, call := range emitterCalls(string(body)) {
			if strings.Contains(call, `"amount"`) ||
				strings.Contains(call, `"transaction_amount"`) ||
				strings.Contains(call, `"total_amount"`) {
				offenders = append(offenders, filepath.Base(path)+": "+call)
			}
		}
		return nil
	}))

	assert.Empty(t, offenders,
		"an emitter names an amount; FR-090 forbids the figure reaching any log, metric or trace")
}

// emitterCalls returns the full source text of every logging call in src,
// INCLUDING its arguments even when gofmt has wrapped them across lines.
//
// Scanning line by line would be simpler and wrong: gofmt wraps a call as soon
// as it exceeds the line width, so the very mistake this guards against —
// appending one more attribute — is what pushes the attribute onto a line of
// its own, away from the `.WarnContext(` that identifies it as an emitter.
func emitterCalls(src string) []string {
	var found []string
	for _, name := range []string{
		"InfoContext(", "WarnContext(", "ErrorContext(", "DebugContext(",
		".Info(", ".Warn(", ".Error(", ".Debug(",
	} {
		for at := 0; ; {
			i := strings.Index(src[at:], name)
			if i < 0 {
				break
			}
			i += at
			open := i + len(name) - 1 // the '(' itself
			if end := matchParen(src, open); end > 0 {
				found = append(found, strings.Join(strings.Fields(src[i:end+1]), " "))
				at = end
			} else {
				at = open + 1
			}
		}
	}
	return found
}

// matchParen returns the index of the ')' closing the '(' at open, or -1.
// String literals are skipped so a paren inside a message cannot unbalance it.
func matchParen(src string, open int) int {
	depth := 0
	for i := open; i < len(src); i++ {
		switch src[i] {
		case '"':
			for i++; i < len(src); i++ {
				if src[i] == '\\' {
					i++
				} else if src[i] == '"' {
					break
				}
			}
		case '(':
			depth++
		case ')':
			if depth--; depth == 0 {
				return i
			}
		}
	}
	return -1
}

// newFixtureLogging seeds the usual fixture with a logger that records.
func newFixtureLogging(t *testing.T, into *bytes.Buffer) fixture {
	t.Helper()
	return newFixtureLoggingWith(t, into, &noRanking{})
}

func newFixtureLoggingWith(t *testing.T, into *bytes.Buffer, ranking points.Ranking) fixture {
	t.Helper()
	f := newFixture(t, ranking)

	// DEBUG, so nothing is filtered out by level — a figure emitted at debug is
	// still a figure in a log aggregator.
	capturing := logger.NewWithWriter(into, slog.LevelDebug)
	f.svc = points.NewService(f.pool, f.repo, stubTickets{holder: points.TicketHolder{
		TicketID: f.ticketID(t), TicketCode: f.code, EventID: f.eventID,
		Email: f.email, Name: "Ada", Admitted: true,
	}}, ranking, capturing)
	return f
}

// The API half of FR-090. A sale is driven with a distinctive amount and every
// shape the wire carries is marshalled and searched for it.
//
// Marshalled rather than inspected field by field: a nested struct, an embedded
// type or a `json:"-"` removed by accident all change what goes over the wire
// without changing any field this test would think to name.
func TestNoResponseShapeCarriesTheAmount(t *testing.T) {
	f := newFixture(t, &noRanking{})

	result, err := f.sale(t, distinctiveAmount)
	require.NoError(t, err)

	ledger, _, err := f.svc.Ledger(context.Background(), f.eventID,
		points.LedgerFilter{Limit: 50})
	require.NoError(t, err)
	require.NotEmpty(t, ledger, "the sale produced no ledger row, so this proves nothing")

	for name, shape := range map[string]any{
		"SaleResult": result,
		"LedgerRow":  ledger,
	} {
		encoded, err := json.Marshal(shape)
		require.NoError(t, err)
		assert.NotContains(t, string(encoded), distinctiveAmount,
			"%s carries the transaction amount onto the wire", name)
	}
}

// The ONE shape that may carry it, asserted from the other direction.
//
// ─────────────────────────────────────────────────────────────────────────────
// THIS TEST EXISTS SO THE EXCEPTION CANNOT BE LOST BY ACCIDENT.
//
// Constitution Principle XI reached v8.0.0 on 2026-09-04 admitting exactly one
// reader for the transaction amount: an Admin's view of one tenant's own sales.
// The test above is now incomplete on its own — it enumerates shapes by hand, so
// a NEW response carrying the figure passes it silently by not being listed.
//
// So the permission is pinned positively. If the amount stops reaching this
// list, an admin can no longer check a sale against its receipt and the reason
// for the amendment is gone; this fails and says so. And because the exception
// is written down HERE rather than only in prose, narrowing it later is a
// deliberate edit rather than a deletion nobody notices.
//
// What it does NOT relax: no aggregate. The page envelope carries a COUNT of
// rows and nothing summed over money, which is the whole of what still keeps
// merchant revenue invisible.
func TestTheTenantSalesListIsTheOneShapeThatCarriesTheAmount(t *testing.T) {
	f := newFixture(t, &noRanking{})

	_, err := f.sale(t, distinctiveAmount)
	require.NoError(t, err)

	sales, matched, err := f.svc.TenantSales(context.Background(), f.eventID, f.tenantID,
		points.LeaderboardRequest{Limit: 50})
	require.NoError(t, err)
	require.NotEmpty(t, sales, "the sale is not listed, so this proves nothing")
	require.Equal(t, int64(1), matched)

	encoded, err := json.Marshal(sales)
	require.NoError(t, err)
	assert.Contains(t, string(encoded), distinctiveAmount,
		"the one permitted reader no longer returns the amount, so a receipt cannot be checked against its sale")

	// The bound on the exception: one row, its own figure, nothing summed.
	assert.Len(t, sales, 1)
	assert.Equal(t, distinctiveAmount, sales[0].Amount.String())
}
