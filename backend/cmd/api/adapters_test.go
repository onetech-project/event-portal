package main

import (
	"context"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/google/uuid"
	"github.com/shopspring/decimal"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/logger"
)

// The ranking adapter files every call under the window it was HANDED.
//
// It once filed every Apply under the all-time window whatever the domain
// meant, and a board read under a set duration then served a ranking no credit
// ever reached (2026-09-17). Which rankings an entry belongs to is decided in
// the points domain and tested there; this holds the hop to passing it on.

func rankingAdapter(t *testing.T) pointsRankingAdapter {
	t.Helper()
	mr := miniredis.RunT(t)
	c, err := cache.NewRedis("redis://"+mr.Addr(), time.Minute, logger.New(logger.LevelError), nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = c.Close() })
	return pointsRankingAdapter{ranking: cache.NewRedisRanking(c, 10*time.Minute)}
}

func TestAnApplyWithBoundsReachesThatWindowsRanking(t *testing.T) {
	a := rankingAdapter(t)
	ctx := context.Background()
	event := uuid.New()
	from := time.Date(2026, 8, 31, 17, 0, 0, 0, time.UTC)
	to := time.Date(2026, 9, 23, 17, 0, 0, 0, time.UTC)

	// A board read under the duration built its ranking.
	require.NoError(t, a.Materialise(ctx, event, &from, &to, []points.RankedEmail{
		{Email: "leader@example.com", Points: decimal.NewFromInt(210), LastAt: from.Add(time.Hour)},
	}))

	require.NoError(t, a.Apply(ctx, event, &from, &to, "newcomer@example.com",
		decimal.NewFromInt(400), time.Date(2026, 9, 17, 1, 58, 44, 0, time.UTC)))

	top, err := a.Top(ctx, event, &from, &to, 10)
	require.NoError(t, err)
	require.Len(t, top, 2, "the entry never reached the ranking of the window it was applied to")
	assert.Equal(t, "newcomer@example.com", top[0].Email)
	assert.True(t, top[0].Points.Equal(decimal.NewFromInt(400)))
}

func TestADropDiscardsOnlyThatWindowsRanking(t *testing.T) {
	a := rankingAdapter(t)
	ctx := context.Background()
	event := uuid.New()
	from := time.Date(2026, 8, 31, 17, 0, 0, 0, time.UTC)
	to := time.Date(2026, 9, 23, 17, 0, 0, 0, time.UTC)

	require.NoError(t, a.Materialise(ctx, event, &from, &to, nil))
	require.NoError(t, a.Materialise(ctx, event, nil, nil, nil))

	require.NoError(t, a.Drop(ctx, event, &from, &to))

	built, err := a.Materialised(ctx, event, &from, &to)
	require.NoError(t, err)
	assert.False(t, built, "the dropped window still reports as built")

	built, err = a.Materialised(ctx, event, nil, nil)
	require.NoError(t, err)
	assert.True(t, built, "dropping one window discarded the all-time ranking too")
}
