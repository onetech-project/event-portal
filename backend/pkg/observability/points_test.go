package observability_test

import (
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/observability"
)

/*
The points instruments (spec 027 T115).

They exist because Principle VII makes the cache fail-open: a projection that
has silently stopped tracking looks exactly like one that is working, from every
surface a person looks at. The ledger stays right, so nothing breaks — the
leaderboard just drifts.
*/

func pointsScrape(t *testing.T, reg *prometheus.Registry) string {
	t.Helper()
	families, err := reg.Gather()
	require.NoError(t, err)

	var b strings.Builder
	for _, f := range families {
		for _, m := range f.GetMetric() {
			b.WriteString(f.GetName())
			if c := m.GetCounter(); c != nil {
				b.WriteString(" " + formatFloat(c.GetValue()))
			}
			if h := m.GetHistogram(); h != nil {
				b.WriteString(" count=" + formatFloat(float64(h.GetSampleCount())))
			}
			b.WriteString("\n")
		}
	}
	return b.String()
}

func formatFloat(f float64) string {
	return strconv.FormatFloat(f, 'f', -1, 64)
}

func TestTheInstrumentsAreRegisteredAndCollectable(t *testing.T) {
	reg := prometheus.NewRegistry()
	m := observability.NewPointsMetrics(reg)

	m.ObserveProjection(12 * time.Millisecond)
	m.ProjectionFailed()
	m.ObserveReconciliation(50, 3)

	scraped := pointsScrape(t, reg)
	for _, name := range []string{
		"points_projection_lag_seconds",
		"points_projection_failures_total",
		"points_reconcile_checked_total",
		"points_reconcile_drifted_total",
	} {
		assert.Contains(t, scraped, name)
	}
}

func TestANilRegistererLeavesUsableNoOps(t *testing.T) {
	// The contract that lets cmd/api wire telemetry unconditionally: with
	// metrics switched off the instruments still accept writes rather than
	// requiring the caller to remember a branch — or to pass nil INTO the
	// domain, where every report site would then need a guard.
	m := observability.NewPointsMetrics(nil)

	assert.NotPanics(t, func() {
		m.ObserveProjection(time.Second)
		m.ProjectionFailed()
		m.ObserveReconciliation(1, 0)
	})
}

func TestANilPointsMetricsIsAlsoSafe(t *testing.T) {
	// The domain holds this behind an interface and nil means "no telemetry".
	// A typed-nil reaching a method must not take down a sale that has already
	// committed — the whole point of reporting AFTER the commit.
	var m *observability.PointsMetrics

	assert.NotPanics(t, func() {
		m.ObserveProjection(time.Second)
		m.ProjectionFailed()
		m.ObserveReconciliation(1, 0)
	})
}

func TestAClockSkewedProjectionIsDroppedNotClamped(t *testing.T) {
	// A negative lag means the entry's timestamp is ahead of this process's
	// clock — the database and the API disagreeing, which happens. Recording it
	// as an instant projection would quietly improve the histogram every time
	// the clocks slip, which is the opposite of what an instrument is for.
	reg := prometheus.NewRegistry()
	m := observability.NewPointsMetrics(reg)

	m.ObserveProjection(-5 * time.Second)

	assert.Contains(t, pointsScrape(t, reg), "points_projection_lag_seconds count=0")
}
