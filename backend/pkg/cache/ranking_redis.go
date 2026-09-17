package cache

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/shopspring/decimal"
)

// RedisRanking is the Redis-backed Ranking store.
//
// # Key layout
//
//	pts:rank:{ev:<uuid>}:<from>-<to>:m   STRING  materialisation marker
//	pts:rank:{ev:<uuid>}:<from>-<to>:z   ZSET    member = email, score = points
//	pts:rank:{ev:<uuid>}:<from>-<to>:t   HASH    email -> last scoring time
//
// The `{ev:<uuid>}` hash tag puts an event's three keys in one Redis slot,
// which is what makes the multi-key Lua below legal under cluster mode.
//
// # No epoch fence, deliberately
//
// research.md decision 2 also lists a `:epoch` INCR key. It is not implemented,
// and the omission is a decision rather than an oversight: the window bounds are
// already IN the key, so a window change needs no invalidation, and Drop is
// given the exact window it should remove. That leaves the fence with one job —
// dropping every window of an event without enumerating them — which no caller
// has. Implementing it would put an epoch read in front of every ranking
// operation, costing a round trip on the read path to solve a problem nothing
// asks. If that caller ever appears, the fence is the right answer then.
type RedisRanking struct {
	client *redis.Client
	ttl    time.Duration
}

// NewRedisRanking builds a ranking store over an existing cache connection, so
// the ranking and the list cache share one pool and one set of timeouts.
func NewRedisRanking(c *Redis, ttl time.Duration) *RedisRanking {
	return &RedisRanking{client: c.client, ttl: ttl}
}

func (r *RedisRanking) Enabled() bool { return true }

// applyScript moves one email's total, and does nothing at all when the window
// has not been materialised.
//
// It is a script rather than three commands for two reasons. The marker check
// and the increment must not race a concurrent Materialise — otherwise a delta
// lands in a window that is being rebuilt and is counted twice. And the
// timestamp is a MAX, which is a read-then-write: doing that from Go would let
// two concurrent awards each write their own value and lose the later one.
//
// Note what it does NOT do: touch the TTL. The expiry is absolute from
// materialisation, so drift from a lost increment cannot outlive it. Refreshing
// here would make a busy event's drift immortal.
var applyScript = redis.NewScript(`
	if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
	redis.call('ZINCRBY', KEYS[2], ARGV[2], ARGV[1])
	local seen = redis.call('HGET', KEYS[3], ARGV[1])
	if not seen or tonumber(seen) < tonumber(ARGV[3]) then
		redis.call('HSET', KEYS[3], ARGV[1], ARGV[3])
	end
	return 1
`)

// admitScript adds a visitor the gate admitted, on zero, at the moment of
// admission — and does nothing at all when the window has not been materialised,
// for Apply's reason: a member added to an unbuilt window is a ranking of one.
//
// NX on BOTH writes (spec 029 FR-008, research R26). A second ticket for the same
// address, a signal arriving after a rebuild already counted the visitor, or an
// admission for somebody who has scored must change nothing: their score is the
// ledger's, and their instant is either their last movement or an earlier
// admission. Like Apply, it never touches the TTL.
var admitScript = redis.NewScript(`
	if redis.call('EXISTS', KEYS[1]) == 0 then return 0 end
	redis.call('ZADD', KEYS[2], 'NX', 0, ARGV[1])
	redis.call('HSETNX', KEYS[3], ARGV[1], ARGV[2])
	return 1
`)

func (r *RedisRanking) Materialised(ctx context.Context, w Window) (bool, error) {
	n, err := r.client.Exists(ctx, markerKey(w)).Result()
	if err != nil {
		return false, fmt.Errorf("ranking: check materialised: %w", err)
	}
	return n == 1, nil
}

// Materialise replaces the window wholesale.
//
// The marker is written even when entries is empty, and that is the entire
// reason it exists: a Redis ZSET cannot be empty, so an event with no points
// yet would otherwise look identical to one never built — and the first award
// would then materialise a ranking from a single delta instead of the ledger.
func (r *RedisRanking) Materialise(ctx context.Context, w Window, entries []RankEntry) error {
	mk, zk, tk := markerKey(w), scoreKey(w), timeKey(w)

	pipe := r.client.TxPipeline()
	pipe.Del(ctx, zk, tk)
	if len(entries) > 0 {
		members := make([]redis.Z, 0, len(entries))
		times := make(map[string]any, len(entries))
		for _, e := range entries {
			score, _ := e.Points.Float64()
			members = append(members, redis.Z{Score: score, Member: e.Email})
			times[e.Email] = strconv.FormatInt(e.LastAt.UnixMicro(), 10)
		}
		pipe.ZAdd(ctx, zk, members...)
		pipe.HSet(ctx, tk, times)
		pipe.Expire(ctx, zk, r.ttl)
		pipe.Expire(ctx, tk, r.ttl)
	}
	pipe.Set(ctx, mk, "1", r.ttl)

	if _, err := pipe.Exec(ctx); err != nil {
		return fmt.Errorf("ranking: materialise: %w", err)
	}
	return nil
}

func (r *RedisRanking) Apply(ctx context.Context, w Window, email string, delta decimal.Decimal, occurredAt time.Time) error {
	if occurredAt.Before(w.From) || (!w.To.IsZero() && !occurredAt.Before(w.To)) {
		// Out of the window this key describes. Dropping it here is what makes
		// "an adjustment dated inside a CLOSED window counts, by its own
		// timestamp" work: entries are placed by their own time, so a closed
		// window's aggregate stays stable instead of absorbing today's writes.
		return nil
	}

	f, _ := delta.Float64()
	err := applyScript.Run(ctx, r.client,
		[]string{markerKey(w), scoreKey(w), timeKey(w)},
		email, strconv.FormatFloat(f, 'f', -1, 64), strconv.FormatInt(occurredAt.UnixMicro(), 10),
	).Err()
	if err != nil {
		return fmt.Errorf("ranking: apply: %w", err)
	}
	return nil
}

// Admit ignores the window's dates, unlike Apply, and that difference is the rule
// rather than an omission: the window decides which POINTS count, never who is
// on the board (clarified 2026-09-17).
func (r *RedisRanking) Admit(ctx context.Context, w Window, email string, admittedAt time.Time) error {
	err := admitScript.Run(ctx, r.client,
		[]string{markerKey(w), scoreKey(w), timeKey(w)},
		email, strconv.FormatInt(admittedAt.UnixMicro(), 10),
	).Err()
	if err != nil {
		return fmt.Errorf("ranking: admit: %w", err)
	}
	return nil
}

func (r *RedisRanking) Top(ctx context.Context, w Window, limit int) ([]RankEntry, error) {
	if limit <= 0 {
		return nil, nil
	}
	// One more than asked for, so a tie straddling the boundary is visible and
	// can be ordered before the list is cut.
	z, err := r.client.ZRevRangeWithScores(ctx, scoreKey(w), 0, int64(limit)).Result()
	if err != nil {
		return nil, fmt.Errorf("ranking: top: %w", err)
	}
	if len(z) == 0 {
		return nil, nil
	}

	/*
		THE WHOLE TIE AT THE CUT, NOT ONE MEMBER PAST IT (research R26).

		`limit+1` shows that a tie crosses the boundary; it does not bring the
		tie. With one competitor either side that was enough. With hundreds of
		admitted visitors on zero it is not: Redis orders equal scores by member,
		so WHICH of them made the Top 20 was decided by their addresses sorted
		backwards, and the re-sort below could only order the wrong people.

		Every member above the boundary score is already here — a ZSET yields
		higher scores first — so reading the members AT that score completes the
		set the comparator needs. The cost is one HMGET per tied member per read.
	*/
	if len(z) > limit && z[limit].Score == z[limit-1].Score {
		boundary := strconv.FormatFloat(z[limit-1].Score, 'f', -1, 64)
		tied, err := r.client.ZRangeByScoreWithScores(ctx, scoreKey(w),
			&redis.ZRangeBy{Min: boundary, Max: boundary}).Result()
		if err != nil {
			return nil, fmt.Errorf("ranking: top tie: %w", err)
		}
		above := z[:0:0]
		for _, member := range z {
			if member.Score != z[limit-1].Score {
				above = append(above, member)
			}
		}
		z = append(above, tied...)
	}

	entries, err := r.withTimes(ctx, w, z)
	if err != nil {
		return nil, err
	}
	sortRanked(entries)
	if len(entries) > limit {
		entries = entries[:limit]
	}
	for i := range entries {
		entries[i].Rank = i + 1
	}
	return entries, nil
}

// Page returns one slice of the ranking, ranked from the TOP rather than from
// the slice.
//
// ─────────────────────────────────────────────────────────────────────────────
// IT READS FROM 0 EVERY TIME, AND THAT IS NOT AN OVERSIGHT.
//
// A ZSET orders by score alone, and FR-129 breaks ties by who reached the score
// FIRST — an ordering a float64 has no room for. So the entries are re-sorted
// in Go against the full comparator before they can be cut, which means the
// rows before the offset have to be present to be sorted past. ZREVRANGE from
// an offset would slice by SCORE order and then re-sort a window that had
// already lost the row that belonged in it.
//
// The cost is bounded and small: this reads offset+limit entries from an
// in-memory sorted set, where the alternative it exists to avoid is aggregating
// the whole ledger in Postgres.
// ─────────────────────────────────────────────────────────────────────────────
func (r *RedisRanking) Page(ctx context.Context, w Window, offset, limit int) ([]RankEntry, error) {
	if limit <= 0 || offset < 0 {
		return nil, nil
	}

	// One past the end, so a tie straddling the boundary is visible and can be
	// ordered before the list is cut — the same reason Top fetches limit+1.
	entries, err := r.Top(ctx, w, offset+limit+1)
	if err != nil {
		return nil, err
	}
	if offset >= len(entries) {
		return nil, nil
	}
	entries = entries[offset:]
	if len(entries) > limit {
		entries = entries[:limit]
	}
	return entries, nil
}

// Count reports how many competitors the window holds. ZCARD, so it does not
// read the members.
func (r *RedisRanking) Count(ctx context.Context, w Window) (int64, error) {
	n, err := r.client.ZCard(ctx, scoreKey(w)).Result()
	if err != nil {
		return 0, fmt.Errorf("ranking: count: %w", err)
	}
	return n, nil
}

func (r *RedisRanking) Rank(ctx context.Context, w Window, email string) (RankEntry, bool, error) {
	score, err := r.client.ZScore(ctx, scoreKey(w), email).Result()
	if err == redis.Nil {
		return RankEntry{}, false, nil
	}
	if err != nil {
		return RankEntry{}, false, fmt.Errorf("ranking: rank: %w", err)
	}

	// ZRevRank orders ties by member lexicographically, which is not this
	// system's tie-break. The position is reported from the count of strictly
	// higher scores instead, so everyone tied shares a rank — and the caller is
	// told the score, which is what the display actually needs.
	higher, err := r.client.ZCount(ctx, scoreKey(w),
		"("+strconv.FormatFloat(score, 'f', -1, 64), "+inf").Result()
	if err != nil {
		return RankEntry{}, false, fmt.Errorf("ranking: rank count: %w", err)
	}

	last, err := r.client.HGet(ctx, timeKey(w), email).Result()
	if err != nil && err != redis.Nil {
		return RankEntry{}, false, fmt.Errorf("ranking: rank time: %w", err)
	}

	return RankEntry{
		Email:  email,
		Points: decimal.NewFromFloat(score),
		LastAt: microsToTime(last),
		Rank:   int(higher) + 1,
	}, true, nil
}

func (r *RedisRanking) Drop(ctx context.Context, w Window) error {
	if err := r.client.Del(ctx, markerKey(w), scoreKey(w), timeKey(w)).Err(); err != nil {
		return fmt.Errorf("ranking: drop: %w", err)
	}
	return nil
}

// withTimes attaches each member's last-scoring time, for the tie-break.
func (r *RedisRanking) withTimes(ctx context.Context, w Window, z []redis.Z) ([]RankEntry, error) {
	emails := make([]string, len(z))
	for i, m := range z {
		emails[i], _ = m.Member.(string)
	}

	times, err := r.client.HMGet(ctx, timeKey(w), emails...).Result()
	if err != nil {
		return nil, fmt.Errorf("ranking: read tie-break times: %w", err)
	}

	entries := make([]RankEntry, len(z))
	for i, m := range z {
		var raw string
		if i < len(times) {
			raw, _ = times[i].(string)
		}
		entries[i] = RankEntry{
			Email:  emails[i],
			Points: decimal.NewFromFloat(m.Score),
			LastAt: microsToTime(raw),
		}
	}
	return entries, nil
}

// sortRanked orders by points descending, then by who got there FIRST.
//
// A ZSET score is a float64 with no room for a second ordering key, which is
// why the tie-break cannot live in Redis's own ordering and is applied here
// instead. An entry with no recorded time sorts last among its ties rather than
// first: a missing timestamp is not evidence of being early.
func sortRanked(entries []RankEntry) {
	sort.SliceStable(entries, func(i, j int) bool {
		if !entries[i].Points.Equal(entries[j].Points) {
			return entries[i].Points.GreaterThan(entries[j].Points)
		}
		a, b := entries[i].LastAt, entries[j].LastAt
		if !a.Equal(b) {
			switch {
			case a.IsZero():
				return false
			case b.IsZero():
				return true
			default:
				return a.Before(b)
			}
		}
		// The address last, as the ledger path's sortStandings ends: a tie on
		// score AND instant must not be left to Redis's member order, or a flush
		// re-orders two visitors nothing distinguishes.
		return entries[i].Email < entries[j].Email
	})
}

// --- keys ------------------------------------------------------------------

func windowPrefix(w Window) string {
	return fmt.Sprintf("pts:rank:{ev:%s}:%s-%s", w.EventID, bound(w.From), bound(w.To))
}

func markerKey(w Window) string { return windowPrefix(w) + ":m" }
func scoreKey(w Window) string  { return windowPrefix(w) + ":z" }
func timeKey(w Window) string   { return windowPrefix(w) + ":t" }

// bound renders one edge of a window. An unbounded edge is a word rather than a
// number so it cannot collide with a real microsecond value, and so a key is
// legible when someone is staring at redis-cli wondering why a window missed.
func bound(t time.Time) string {
	if t.IsZero() {
		return "open"
	}
	return strconv.FormatInt(t.UnixMicro(), 10)
}

func microsToTime(raw string) time.Time {
	if raw == "" {
		return time.Time{}
	}
	micros, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return time.Time{}
	}
	return time.UnixMicro(micros).UTC()
}

// compile-time check
var _ Ranking = (*RedisRanking)(nil)
