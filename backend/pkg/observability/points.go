package observability

import (
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

// PointsMetrics instruments the gap between the ledger and the cached ranking
// (Constitution Principle XI, spec 027 FR-135 to FR-139).
//
// ─────────────────────────────────────────────────────────────────────────────
// WHY THIS SUBSYSTEM NEEDS ITS OWN INSTRUMENTS.
//
// Principle VII makes the cache fail-open: awarding points commits and appears
// in the ledger whether or not the cached total updates. That is the correct
// behaviour and it is also the problem — a cache that has silently stopped
// tracking looks exactly like a cache that is working, from every surface a
// person looks at. The ledger stays right, so nothing is wrong; the leaderboard
// simply drifts, and nobody finds out until someone disputes their rank.
//
// So the two things worth measuring are the two that are otherwise invisible:
// how far behind the projection runs, and how often the cache and the ledger
// disagree when something checks.
//
// NO LABELS. Not an oversight: the obvious label is the event id, which is
// unbounded — every event a deployment ever runs would become a permanent time
// series. The reconciliation endpoint names the event when a person asks; these
// answer "is the projection healthy at all", which needs no dimension.
// ─────────────────────────────────────────────────────────────────────────────
type PointsMetrics struct {
	projectionLag    prometheus.Histogram
	projectionFailed prometheus.Counter
	reconcileChecked prometheus.Counter
	reconcileDrifted prometheus.Counter
	storySubmissions *prometheus.CounterVec
}

// NewPointsMetrics registers the points instruments on the given registry.
//
// A nil registerer SKIPS registration and leaves the instruments as cheap
// unregistered no-ops, the same contract NewMetrics carries. That is what lets
// the caller wire telemetry unconditionally: with metrics switched off the
// counters still exist and still accept writes, and nothing has to remember to
// pass nil into the domain instead.
func NewPointsMetrics(registry prometheus.Registerer) *PointsMetrics {
	m := &PointsMetrics{
		projectionLag: prometheus.NewHistogram(prometheus.HistogramOpts{
			Name: "points_projection_lag_seconds",
			Help: "Seconds between a ledger entry committing and the cached total reflecting it.",
			// Sub-second at the bottom because the healthy case is a Redis round
			// trip immediately after commit, and the interesting question there
			// is whether it is milliseconds or tens of them. The top buckets
			// exist for the unhealthy case — a slow or retrying cache — which is
			// what the alert would fire on.
			Buckets: []float64{0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5, 30},
		}),
		projectionFailed: prometheus.NewCounter(prometheus.CounterOpts{
			Name: "points_projection_failures_total",
			Help: "Cached totals that could not be updated after a committed ledger entry.",
		}),
		reconcileChecked: prometheus.NewCounter(prometheus.CounterOpts{
			Name: "points_reconcile_checked_total",
			Help: "Balances compared against the ledger during reconciliation.",
		}),
		reconcileDrifted: prometheus.NewCounter(prometheus.CounterOpts{
			Name: "points_reconcile_drifted_total",
			Help: "Balances found to disagree with the ledger during reconciliation.",
		}),
		// The ONE labelled instrument here, and the label is bounded by
		// construction: `credited` plus the refusal codes (spec 029 research
		// R23). It is what makes an unverified point source legible — a day
		// where refusals outnumber credits is worth seeing, and no surface
		// reports that. It carries no event id, no email and no link.
		storySubmissions: prometheus.NewCounterVec(prometheus.CounterOpts{
			Name: "points_story_submissions_total",
			Help: "Instagram Story mission claims, by outcome (credited, or the refusal's code).",
		}, []string{"outcome"}),
	}

	if registry != nil {
		registry.MustRegister(
			m.projectionLag,
			m.projectionFailed,
			m.reconcileChecked,
			m.reconcileDrifted,
			m.storySubmissions,
		)
	}
	return m
}

// ObserveProjection records how long a committed entry took to reach the cache.
//
// A negative duration is DROPPED rather than clamped to zero. It means the
// entry's timestamp is ahead of this process's clock — the database and the API
// disagreeing, which happens — and recording it as an instant projection would
// quietly improve the histogram every time the clocks slip.
func (m *PointsMetrics) ObserveProjection(d time.Duration) {
	if m == nil || d < 0 {
		return
	}
	m.projectionLag.Observe(d.Seconds())
}

// ProjectionFailed records a cached total that could not be updated. The ledger
// entry committed regardless — that is the fail-open rule, and this counter is
// how the consequence stops being silent.
func (m *PointsMetrics) ProjectionFailed() {
	if m == nil {
		return
	}
	m.projectionFailed.Inc()
}

// ObserveReconciliation records what a reconciliation pass found.
//
// Both numbers, always — a drift count with no denominator cannot be read.
// "3 drifted" is an emergency out of 5 and a rounding error out of 50,000.
func (m *PointsMetrics) ObserveReconciliation(checked, drifted int) {
	if m == nil {
		return
	}
	m.reconcileChecked.Add(float64(checked))
	m.reconcileDrifted.Add(float64(drifted))
}

// ObserveStorySubmission counts one mission claim by its outcome: `credited`,
// or the code of the refusal that stopped it (spec 029 FR-074).
func (m *PointsMetrics) ObserveStorySubmission(outcome string) {
	if m == nil {
		return
	}
	m.storySubmissions.WithLabelValues(outcome).Inc()
}
