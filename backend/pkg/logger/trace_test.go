package logger_test

import (
	"bytes"
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel/trace"

	"github.com/manjo/ticketing/backend/pkg/logger"
)

// spanContext builds a valid, sampled SpanContext without needing a real SDK.
func spanContext(t *testing.T) trace.SpanContext {
	t.Helper()

	traceID, err := trace.TraceIDFromHex("4bf92f3577b34da6a3ce929d0e0e4736")
	require.NoError(t, err)
	spanID, err := trace.SpanIDFromHex("00f067aa0ba902b7")
	require.NoError(t, err)

	return trace.NewSpanContext(trace.SpanContextConfig{
		TraceID:    traceID,
		SpanID:     spanID,
		TraceFlags: trace.FlagsSampled,
	})
}

// Correlating a log line with its trace is the whole point of running both:
// Grafana links from a Loki line to the Tempo trace through these two fields.
func TestTraceIDsAreAddedWhenTheContextCarriesASpan(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo)

	ctx := trace.ContextWithSpanContext(context.Background(), spanContext(t))
	log.InfoContext(ctx, "checkout completed", "order_number", "ORD-1")

	entry := decode(t, &buf)
	assert.Equal(t, "4bf92f3577b34da6a3ce929d0e0e4736", entry["trace_id"])
	assert.Equal(t, "00f067aa0ba902b7", entry["span_id"])
	assert.Equal(t, "ORD-1", entry["order_number"])
}

func TestNoTraceFieldsWithoutASpan(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo)

	log.InfoContext(context.Background(), "no span here")

	entry := decode(t, &buf)
	assert.NotContains(t, entry, "trace_id")
	assert.NotContains(t, entry, "span_id")
}

// A non-context call must still work; it simply carries no correlation.
func TestPlainLoggingStillWorks(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo)

	log.Info("plain message", "key", "value")

	entry := decode(t, &buf)
	assert.Equal(t, "plain message", entry["msg"])
	assert.Equal(t, "value", entry["key"])
	assert.NotContains(t, entry, "trace_id")
}

func TestTraceFieldsSurviveWith(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo).With("provider", "manjo")

	ctx := trace.ContextWithSpanContext(context.Background(), spanContext(t))
	log.InfoContext(ctx, "webhook received")

	entry := decode(t, &buf)
	assert.Equal(t, "manjo", entry["provider"])
	assert.Equal(t, "4bf92f3577b34da6a3ce929d0e0e4736", entry["trace_id"])
}

// An unsampled or invalid span context has no trace worth linking to.
func TestAnInvalidSpanContextAddsNothing(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo)

	ctx := trace.ContextWithSpanContext(context.Background(), trace.SpanContext{})
	log.InfoContext(ctx, "no valid span")

	entry := decode(t, &buf)
	assert.NotContains(t, entry, "trace_id")
}

func TestServiceFieldsAreAttachedWhenConfigured(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo).
		With("service_name", "ticketing-api", "environment", "local")

	log.Info("started")

	entry := decode(t, &buf)
	assert.Equal(t, "ticketing-api", entry["service_name"])
	assert.Equal(t, "local", entry["environment"])
}

// A grouped logger is still a traced logger. WithGroup has to rewrap rather than
// return the inner handler, or a domain that groups its fields would quietly
// drop the trace correlation and break the Loki→Tempo pivot for exactly the
// lines a developer reached for the grouping to make readable.
//
// The stamping happens on the RECORD, so a grouped handler nests the two fields
// inside its group rather than leaving them at the top level. That is worth
// pinning: a Loki query written against an ungrouped line's `trace_id` does not
// match `payment.trace_id`, so grouping is not free at the query end even though
// the correlation itself survives.
func TestGroupedLoggersStillStampTheTrace(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo).WithGroup("payment")
	ctx := trace.ContextWithSpanContext(context.Background(), spanContext(t))

	log.InfoContext(ctx, "settled", "order_number", "ORD-1")

	line := decode(t, &buf)
	group, ok := line["payment"].(map[string]any)
	require.True(t, ok, "the group nests the record's attributes")
	assert.Equal(t, "4bf92f3577b34da6a3ce929d0e0e4736", group["trace_id"],
		"the correlation survives the group — nested, not dropped")
	assert.Equal(t, "00f067aa0ba902b7", group["span_id"])
	assert.Equal(t, "ORD-1", group["order_number"])
	assert.Nil(t, line["trace_id"], "and it is no longer at the top level")
}

// Nesting groups keeps rewrapping, so the correlation survives however deep the
// caller goes.
func TestNestedGroupsStillStampTheTrace(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo).WithGroup("outer").WithGroup("inner")

	log.InfoContext(trace.ContextWithSpanContext(context.Background(), spanContext(t)), "deep")

	line := decode(t, &buf)
	outer, ok := line["outer"].(map[string]any)
	require.True(t, ok)
	inner, ok := outer["inner"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "4bf92f3577b34da6a3ce929d0e0e4736", inner["trace_id"])
}

// WithAttrs and WithGroup compose: attributes bound before the group stay where
// they were bound, at the top level, while the record's own fields nest.
func TestBoundAttributesSurviveGrouping(t *testing.T) {
	var buf bytes.Buffer
	log := logger.NewWithWriter(&buf, logger.LevelInfo).
		With("component", "sweeper").
		WithGroup("order")

	log.InfoContext(trace.ContextWithSpanContext(context.Background(), spanContext(t)), "expired", "id", "abc")

	line := decode(t, &buf)
	assert.Equal(t, "sweeper", line["component"], "bound before the group, so outside it")
	group, ok := line["order"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "abc", group["id"])
	assert.Equal(t, "4bf92f3577b34da6a3ce929d0e0e4736", group["trace_id"])
}

// New is the process logger: the same JSON handler, writing to stdout so the
// container runtime captures it and Alloy ships it to Loki without a parsing
// rule. It differs from NewWithWriter only in its destination, so what is worth
// asserting is that the level it was built with is honoured.
func TestNewBuildsALeveledProcessLogger(t *testing.T) {
	log := logger.New(logger.LevelWarn)

	require.NotNil(t, log)
	ctx := context.Background()
	assert.False(t, log.Enabled(ctx, logger.LevelInfo), "info is below the configured level")
	assert.True(t, log.Enabled(ctx, logger.LevelWarn))
	assert.True(t, log.Enabled(ctx, logger.LevelError))
}

// And the level is honoured whatever it is set to, which is what makes
// LOG_LEVEL a working control rather than a recorded preference.
func TestNewHonoursEveryLevel(t *testing.T) {
	ctx := context.Background()

	debug := logger.New(logger.LevelDebug)
	assert.True(t, debug.Enabled(ctx, logger.LevelDebug))

	errorOnly := logger.New(logger.LevelError)
	assert.False(t, errorOnly.Enabled(ctx, logger.LevelWarn))
	assert.True(t, errorOnly.Enabled(ctx, logger.LevelError))
}
