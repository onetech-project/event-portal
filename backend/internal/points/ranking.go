package points

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/internal/points/pointssql"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/timezone"
)

// The leaderboard (FR-126 to FR-139).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE LEDGER IS THE RANKING. THE CACHE IS AN ACCELERATOR AND NOTHING ELSE.
//
// Every ordering this file returns is reproducible from `visitor_point_ledger`
// alone (FR-128). The cached per-email total is a derived copy: flushing it
// costs latency and nothing else (FR-136), it being unreachable degrades a READ
// and never an award (FR-137), and where the two disagree the ledger is right by
// definition and the cache is replaced (FR-139).
//
// That is why the fallback below is not an error path. It is the SAME answer
// computed a slower way, and `TestTheLedgerFallbackReturnsTheSameOrder` holds
// the two to each other.
// ─────────────────────────────────────────────────────────────────────────────

// Standing is one competitor's place in a ranking.
type Standing struct {
	Rank  int
	Email string
	// Username is the visitor's display handle (FR-169). One address at one
	// event has one, so this is a property of the ADDRESS rather than of any
	// ticket. Empty when it has not been resolved yet — the sorted set holds
	// none, so a row from the accelerator arrives without one.
	Username string
	// UsernameChosen reports that Username is a name the visitor chose rather
	// than their default handle (spec 029), which is what an admin can reset.
	UsernameChosen bool
	Points         decimal.Decimal
	// LastAt is when this email last scored inside the window. It is the
	// tie-break (FR-129) and is carried so a caller can show why two equal
	// scores are ordered as they are.
	LastAt time.Time
	// Balance is the visitor's ALL-TIME total for this event, which is NOT the
	// same quantity as Points above — Points counts only what falls inside the
	// leaderboard window (FR-127). They are identical until a window is set.
	//
	// Carried because the adjustment dialog opens from a row and may not deduct
	// past it (FR-110, amended 2026-09-11). The number the screen shows has to be
	// the number the endpoint caps against, or an admin is refused an amount the
	// screen accepted.
	Balance decimal.Decimal
}

// LeaderboardWindow is the configured duration. A nil bound is unbounded on
// that side, which is the default all-time ranking.
type LeaderboardWindow struct {
	From *time.Time
	To   *time.Time
}

// Leaderboard returns the ranking for an event's configured window.
//
// ## The read path, in order
//
//  1. Ask the cache whether this window is MATERIALISED. Not "is it empty" —
//     a ZSET cannot be empty, so an unbuilt window and one with no qualifying
//     movements are the same absence, and the marker is what tells them apart.
//  2. If it is, read the top from the cache.
//  3. If it is not — or the cache is unreachable, or disabled — aggregate the
//     ledger and materialise the result for next time.
//
// Step 3 is the correct answer either way. Nothing here reports a cache failure
// to the caller, because a slower right answer is not a failure (FR-136).
func (s *Service) Leaderboard(ctx context.Context, eventID uuid.UUID, limit int) ([]Standing, LeaderboardWindow, error) {
	settings, err := s.repo.Settings(ctx, eventID)
	if err != nil {
		return nil, LeaderboardWindow{}, err
	}
	window := LeaderboardWindow{From: settings.LeaderboardFrom, To: settings.LeaderboardTo}

	if limit <= 0 {
		limit = 50
	}

	if cached, ok := s.cachedRanking(ctx, eventID, window, limit); ok {
		return cached, window, nil
	}

	standings, err := s.rankFromLedger(ctx, eventID, window, limit)
	if err != nil {
		return nil, window, err
	}
	return standings, window, nil
}

// PodiumSize is how many competitors the podium holds, and therefore how many
// positions the table skips (FR-172).
//
// Named rather than written as `3` at each site: the podium's size, the table's
// starting position and the pager's total are three numbers that must agree,
// and three literals is how they stop agreeing.
const PodiumSize = 3

// LeaderboardPage is one screen of the leaderboard: the podium, a page of the
// table beneath it, and how many rows the search matched.
type LeaderboardPage struct {
	// Podium is the top three, ALWAYS unfiltered. A search narrows the table
	// and never the podium (FR-172), because the podium answers "who is
	// winning" and that question has nothing to do with what was typed.
	Podium []Standing
	// Standings is the requested page, starting at position PodiumSize+1.
	Standings []Standing
	// Matched counts the rows the search matched BELOW the podium — what the
	// pager divides into pages. The unfiltered total would draw a pager whose
	// last page is empty.
	Matched int64
	Window  LeaderboardWindow
}

// LeaderboardView answers the whole screen (FR-171, FR-172, FR-174).
//
// ─────────────────────────────────────────────────────────────────────────────
// TWO READS, AND ONLY ONE OF THEM CAN USE THE ACCELERATOR.
//
// The podium and an UNFILTERED page come from the sorted set when one is
// materialised. A SEARCH cannot: the set is ordered by score and holds no text
// to match, so a searched read aggregates the ledger instead. That is stated in
// FR-171 as a cost rather than discovered as a surprise — the accelerator helps
// the common read and stops helping exactly when a search is running.
//
// Handles are resolved from Postgres either way, because the sorted set holds
// none. That is a bounded lookup over one page of addresses, not an aggregate.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) LeaderboardView(ctx context.Context, eventID uuid.UUID, q LeaderboardRequest) (LeaderboardPage, error) {
	settings, err := s.repo.Settings(ctx, eventID)
	if err != nil {
		return LeaderboardPage{}, err
	}
	window := LeaderboardWindow{From: settings.LeaderboardFrom, To: settings.LeaderboardTo}
	out := LeaderboardPage{Window: window}

	// The podium first, and never filtered.
	podium, err := s.topOf(ctx, eventID, window)
	if err != nil {
		return LeaderboardPage{}, err
	}
	out.Podium = podium

	if strings.TrimSpace(q.Query) == "" {
		if rows, matched, ok := s.cachedPage(ctx, eventID, window, q); ok {
			out.Standings, out.Matched = rows, matched
			return s.withHandles(ctx, eventID, out)
		}
	}

	page, err := s.repo.RankLedgerPage(ctx, eventID, LeaderboardQuery{
		From: window.From, To: window.To, Query: q.Query,
		Skip: PodiumSize, Limit: q.Limit, Offset: q.Offset,
	})
	if err != nil {
		return LeaderboardPage{}, err
	}
	out.Matched = page.Matched
	out.Standings = make([]Standing, 0, len(page.Rows))
	for _, row := range page.Rows {
		out.Standings = append(out.Standings, Standing{
			Rank: row.Position, Email: row.Email, Username: row.Username,
			UsernameChosen: row.UsernameChosen,
			Points:         row.Points, LastAt: row.LastAt,
		})
	}
	// The ledger path already carried the handles; only the podium still needs
	// them resolved.
	return s.withHandles(ctx, eventID, out)
}

// LeaderboardRequest is one page of the table, plus what was searched for.
type LeaderboardRequest struct {
	Query  string
	Limit  int
	Offset int
}

// topOf reads the podium, preferring the accelerator.
func (s *Service) topOf(ctx context.Context, eventID uuid.UUID, w LeaderboardWindow) ([]Standing, error) {
	if cached, ok := s.cachedRanking(ctx, eventID, w, PodiumSize); ok {
		return cached, nil
	}
	return s.rankFromLedger(ctx, eventID, w, PodiumSize)
}

// cachedPage serves an unfiltered page from the sorted set, or reports that it
// could not — in which case the caller reads the ledger, which is the
// authoritative answer rather than a degraded one (FR-136).
func (s *Service) cachedPage(ctx context.Context, eventID uuid.UUID, w LeaderboardWindow, q LeaderboardRequest) ([]Standing, int64, bool) {
	if s.ranking == nil {
		return nil, 0, false
	}
	built, err := s.ranking.Materialised(ctx, eventID, w.From, w.To)
	if err != nil || !built {
		return nil, 0, false
	}

	total, err := s.ranking.Count(ctx, eventID, w.From, w.To)
	if err != nil {
		s.log.WarnContext(ctx, "ranking count failed; deriving from the ledger",
			"event_id", eventID.String(), "error", err.Error())
		return nil, 0, false
	}

	entries, err := s.ranking.Page(ctx, eventID, w.From, w.To, PodiumSize+q.Offset, q.Limit)
	if err != nil {
		s.log.WarnContext(ctx, "ranking page failed; deriving from the ledger",
			"event_id", eventID.String(), "error", err.Error())
		return nil, 0, false
	}

	rows := make([]Standing, 0, len(entries))
	for i, entry := range entries {
		rows = append(rows, Standing{
			// The position in the WHOLE ranking, not in this page. A page's
			// third row is not "#3".
			Rank:  PodiumSize + q.Offset + i + 1,
			Email: entry.Email, Points: entry.Points, LastAt: entry.LastAt,
		})
	}
	// Below the podium, because that is what the table pages through.
	matched := total - PodiumSize
	if matched < 0 {
		matched = 0
	}
	return rows, matched, true
}

// withHandles fills in every visitor's display handle.
//
// The sorted set holds no handles, so any row that came from it arrives with an
// empty one. Resolved in a single lookup over the addresses actually on screen
// rather than one query per row.
func (s *Service) withHandles(ctx context.Context, eventID uuid.UUID, page LeaderboardPage) (LeaderboardPage, error) {
	// EVERY address on the page, not only the ones missing a handle.
	//
	// The handle lookup skips rows that already carry one — the ledger path
	// resolves them on the way through. BALANCES are carried by nothing, so the
	// early return that used to live here would have skipped them entirely on
	// exactly the path that needs no handles. One list, both lookups.
	all := make([]string, 0, len(page.Podium)+len(page.Standings))
	missing := make([]string, 0, len(all))
	for _, group := range [][]Standing{page.Podium, page.Standings} {
		for _, standing := range group {
			all = append(all, standing.Email)
			if standing.Username == "" {
				missing = append(missing, standing.Email)
			}
		}
	}
	if len(all) == 0 {
		return page, nil
	}

	handles := map[string]Handle{}
	if len(missing) > 0 {
		resolved, err := s.repo.HandlesForEmails(ctx, eventID, missing)
		if err != nil {
			return LeaderboardPage{}, err
		}
		handles = resolved
	}

	balances, err := s.repo.BalancesForEmails(ctx, eventID, all)
	if err != nil {
		return LeaderboardPage{}, err
	}

	for _, group := range [][]Standing{page.Podium, page.Standings} {
		for i := range group {
			if group[i].Username == "" {
				handle := handles[group[i].Email]
				group[i].Username = handle.Username
				group[i].UsernameChosen = handle.Chosen
			}
			// Absent means zero: a visitor with no balance row has never scored,
			// and the map holding nothing for them says exactly that.
			group[i].Balance = balances[CanonicalEmail(group[i].Email)]
		}
	}
	return page, nil
}

// cachedRanking reads the ranking from the accelerator, or reports that it
// could not.
//
// Every failure here — disabled, unreachable, not yet built — returns false and
// is NOT propagated. The caller's fallback is not a degraded answer; it is the
// authoritative one.
func (s *Service) cachedRanking(ctx context.Context, eventID uuid.UUID, w LeaderboardWindow, limit int) ([]Standing, bool) {
	if s.ranking == nil {
		return nil, false
	}

	built, err := s.ranking.Materialised(ctx, eventID, w.From, w.To)
	if err != nil {
		s.log.WarnContext(ctx, "ranking cache unreachable; deriving from the ledger",
			"event_id", eventID.String(), "error", err.Error())
		return nil, false
	}
	if !built {
		return nil, false
	}

	entries, err := s.ranking.Top(ctx, eventID, w.From, w.To, limit)
	if err != nil {
		s.log.WarnContext(ctx, "ranking read failed; deriving from the ledger",
			"event_id", eventID.String(), "error", err.Error())
		return nil, false
	}

	out := make([]Standing, 0, len(entries))
	for i, entry := range entries {
		out = append(out, Standing{
			Rank: i + 1, Email: entry.Email, Points: entry.Points, LastAt: entry.LastAt,
		})
	}
	return out, true
}

// rankFromLedger derives the ranking by aggregating the ledger, and seeds the
// cache with what it found.
//
// The materialisation is deliberately best-effort: it is an optimisation for
// the NEXT read, and failing to store it must not fail this one.
func (s *Service) rankFromLedger(ctx context.Context, eventID uuid.UUID, w LeaderboardWindow, limit int) ([]Standing, error) {
	totals, err := s.repo.TotalsByEmailWithTimes(ctx, eventID, w.From, w.To)
	if err != nil {
		return nil, err
	}

	sortStandings(totals)

	if s.ranking != nil {
		// Seeded with the WHOLE aggregate, not the truncated page: a later read
		// asking for more rows must not be served a ranking that was built from
		// fewer.
		if err := s.ranking.Materialise(ctx, eventID, w.From, w.To, totals); err != nil {
			s.log.WarnContext(ctx, "ranking not cached; the answer is unaffected",
				"event_id", eventID.String(), "error", err.Error())
		}
	}

	if len(totals) > limit {
		totals = totals[:limit]
	}
	out := make([]Standing, 0, len(totals))
	for i, entry := range totals {
		out = append(out, Standing{
			Rank: i + 1, Email: entry.Email, Points: entry.Points, LastAt: entry.LastAt,
		})
	}
	return out, nil
}

// sortStandings orders a ranking the way FR-129 requires.
//
// Points descending, then EARLIER LastAt first: the visitor who reached the tied
// score first ranks higher. Email last, so the order is total — two competitors
// who tied on both score and instant would otherwise be ordered by whatever the
// database happened to return, and two viewers would see different rankings.
//
// A ZERO LastAt RANKS LAST among its ties (FR-009, research R26). It is an
// admission with no recorded moment, and read literally it is before every
// instant there is — which put it FIRST here while the cache's own sort put it
// last. No row could carry one until admission became membership; the first
// flush after that would have re-ordered the board.
func sortStandings(entries []RankedEmail) {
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
		return entries[i].Email < entries[j].Email
	})
}

// SetLeaderboardWindow stores the duration (FR-126, FR-130).
//
// It alters no balance, no ledger entry and no award (FR-131). The window
// decides which entries are COUNTED; the entries are untouched, which is what
// makes changing it safe to do mid-event.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE SAVED DURATION'S CACHED RANKING IS DROPPED. THE OLD ONE IS LEFT TO EXPIRE.
//
// A different window is a different key, so leaving the OLD one alone is safe:
// no board reads it any more. The duration being saved is another matter. It
// may have been set before — set, changed, and set back is exactly what an
// admin trying out "Set Event Time" does — and a ranking built for it then has
// missed every movement made while something else was set, because each entry
// is applied to the duration in force when it committed (Service.project).
// Serving that ranking would hide those points until its TTL lapsed.
//
// "Nothing has to be invalidated" was the reasoning here until 2026-09-17, and
// it holds only if the window never returns to a value it has had before.
//
// After the write, and never able to fail it: a Drop that does not land leaves
// a ranking the TTL still bounds, and refusing the save over a cache fault
// would break FR-137's rule that the cache degrades reads and nothing else.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) SetLeaderboardWindow(ctx context.Context, eventID, author uuid.UUID, w LeaderboardWindow) (LeaderboardWindow, error) {
	if w.From != nil && w.To != nil && !w.From.Before(*w.To) {
		return LeaderboardWindow{}, apperr.BadRequest(apperr.CodeValidation,
			"The leaderboard must end after it starts.").
			WithData(map[string]string{"to": "The leaderboard must end after it starts."})
	}
	if err := s.insideTheEvent(ctx, eventID, w); err != nil {
		return LeaderboardWindow{}, err
	}

	row, err := s.repo.queries.SetLeaderboardWindow(ctx, pointssql.SetLeaderboardWindowParams{
		EventID:         eventID,
		LeaderboardFrom: timestamptz(w.From),
		LeaderboardTo:   timestamptz(w.To),
		UpdatedBy:       author,
	})
	if err != nil {
		return LeaderboardWindow{}, fmt.Errorf("set leaderboard window: %w", err)
	}

	saved := LeaderboardWindow{From: row.LeaderboardFrom, To: row.LeaderboardTo}
	if err := s.ranking.Drop(ctx, eventID, saved.From, saved.To); err != nil {
		s.log.WarnContext(ctx, "cached ranking for the saved duration not discarded; its TTL still bounds it",
			"event_id", eventID.String(), "error", err.Error())
	}
	return saved, nil
}

// insideTheEvent refuses a duration that falls outside the event's own dates
// (clarified 2026-09-16).
//
// ─────────────────────────────────────────────────────────────────────────────
// A WRITE-TIME RULE ON THIS ENDPOINT, NOT AN INVARIANT, and that distinction is
// the decision rather than an accident of where the check sits.
//
// Event dates are editable. Were this an invariant, moving an event a week
// later would strand a duration set weeks earlier in a state the API now
// refuses — and the organiser correcting a date on the Event screen would be
// blocked by a setting on another screen, with nothing on the page they are
// looking at to explain it. So a moved event leaves its stored duration ALONE,
// counting exactly what it counted before; the next save of the DURATION is
// what has to fit.
//
// DAY-GRANULAR, so this and the calendar that feeds it agree exactly. The
// picker disables whole days outside the event, which leaves 00:00 on the first
// day selectable even when the event itself starts at 09:00. A rule tighter
// than the control refuses what the admin was invited to choose.
//
// A NULL BOUND IS NOT OUTSIDE ANYTHING. Unbounded is the all-time board and the
// normal state of a new event (FR-131); only a bound that EXISTS is checked.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) insideTheEvent(ctx context.Context, eventID uuid.UUID, w LeaderboardWindow) error {
	if w.From == nil && w.To == nil {
		return nil
	}

	dates, err := s.eventDates(ctx, eventID)
	if err != nil {
		return err
	}

	zone := timezone.Current()
	opens := startOfDayIn(dates.StartDate, zone)
	closes := endOfDayIn(dates.EndDate, zone)

	// BOTH EDGES FOR BOTH BOUNDS. Checking only "starts too early" and "ends too
	// late" leaves a duration that opens the week AFTER the event finished
	// accepted — a board counting a span with no event in it, which is the exact
	// thing this refuses, arrived at from the other side.
	if w.From != nil && (w.From.Before(opens) || w.From.After(closes)) {
		return apperr.BadRequest(apperr.CodeValidation,
			"The leaderboard must start inside the event's own dates.").
			WithData(map[string]string{"from": "The leaderboard must start inside the event's own dates."})
	}
	if w.To != nil && (w.To.After(closes) || w.To.Before(opens)) {
		return apperr.BadRequest(apperr.CodeValidation,
			"The leaderboard must end inside the event's own dates.").
			WithData(map[string]string{"to": "The leaderboard must end inside the event's own dates."})
	}
	return nil
}

// eventDates reads one event's own span, WHATEVER ITS STATUS, and is the one
// place an absent event becomes EVENT_NOT_FOUND on the staff side.
//
// Not the event provider, which answers for PUBLISHED events only: that is the
// visitor surface's question, and a duration is routinely set — and a board
// routinely read — on an event that is still a draft or already finished.
func (s *Service) eventDates(ctx context.Context, eventID uuid.UUID) (pointssql.EventDatesRow, error) {
	dates, err := s.repo.queries.EventDates(ctx, eventID)
	if errors.Is(err, pgx.ErrNoRows) {
		return pointssql.EventDatesRow{}, errEventNotFound()
	}
	if err != nil {
		return pointssql.EventDatesRow{}, fmt.Errorf("event dates: %w", err)
	}
	return dates, nil
}

// requireEvent refuses an event that does not exist, in any status, with the
// 404 a caller can act on. It is the Super Admin leaderboard's guard: that role
// names the event in the path, and an unknown one otherwise surfaces as a 500,
// a misleading "holds no ticket", or a stream that opens on nothing.
func (s *Service) requireEvent(ctx context.Context, eventID uuid.UUID) error {
	_, err := s.eventDates(ctx, eventID)
	return err
}

// startOfDayIn and endOfDayIn take a stored instant to the edges of the CALENDAR
// DAY it falls on, in the deployment's zone — the same day the admin's calendar
// drew (`APP_TIMEZONE`, never the process zone: see pkg/timezone).
func startOfDayIn(t time.Time, zone *time.Location) time.Time {
	local := t.In(zone)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, zone)
}

func endOfDayIn(t time.Time, zone *time.Location) time.Time {
	return startOfDayIn(t, zone).AddDate(0, 0, 1).Add(-time.Nanosecond)
}

// Drift is one email whose cached total disagreed with the ledger.
type Drift struct {
	Email  string
	Cached decimal.Decimal
	Ledger decimal.Decimal
}

// ReconcileResult is what a reconciliation found and did.
type ReconcileResult struct {
	Checked int
	Drifted []Drift
	// Rebuilt says whether the cache was replaced. It is false only when there
	// is no cache to replace.
	Rebuilt bool
}

// Reconcile recomputes every total from the ledger and reports what differed
// (FR-138, FR-139).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE LEDGER WINS, ALWAYS, AND IN ONE DIRECTION ONLY.
//
// An incremental counter can drift when an update is lost — the award still
// committed, because Apply runs after the transaction and its failure is
// swallowed by design (FR-137). So drift is expected, detectable, and corrected
// by REPLACING the cached value. The reverse — writing a cached total back into
// the ledger — is never done and could not be: the ledger refuses UPDATE.
//
// It reports what differed rather than silently fixing it, because a recurring
// drift is a signal about the system and a silent repair would hide it.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) Reconcile(ctx context.Context, eventID uuid.UUID) (ReconcileResult, error) {
	settings, err := s.repo.Settings(ctx, eventID)
	if err != nil {
		return ReconcileResult{}, err
	}
	from, to := settings.LeaderboardFrom, settings.LeaderboardTo

	truth, err := s.repo.TotalsByEmailWithTimes(ctx, eventID, from, to)
	if err != nil {
		return ReconcileResult{}, err
	}
	sortStandings(truth)

	result := ReconcileResult{Checked: len(truth)}
	if s.ranking == nil {
		return result, nil
	}

	// Compared BEFORE the rebuild, or there would be nothing left to compare.
	for _, entry := range truth {
		cached, found, err := s.ranking.Rank(ctx, eventID, from, to, entry.Email)
		if err != nil {
			s.log.WarnContext(ctx, "cached total unreadable during reconciliation",
				"event_id", eventID.String(), "error", err.Error())
			break
		}
		if found && !cached.Points.Equal(entry.Points) {
			result.Drifted = append(result.Drifted, Drift{
				Email: entry.Email, Cached: cached.Points, Ledger: entry.Points,
			})
		}
	}

	// Reported BEFORE the rebuild, and reported even when nothing drifted: a
	// drift count with no denominator cannot be read — "3 drifted" is an
	// emergency out of 5 and a rounding error out of 50,000 — and a metric that
	// only appears when something is wrong looks identical to one that is not
	// being collected.
	if s.telemetry != nil {
		s.telemetry.ObserveReconciliation(result.Checked, len(result.Drifted))
	}

	if err := s.ranking.Materialise(ctx, eventID, from, to, truth); err != nil {
		return result, fmt.Errorf("rebuild ranking: %w", err)
	}
	result.Rebuilt = true
	return result, nil
}

// TenantVisitors reads one page of the visitors who earned points at a tenant
// (FR-180).
//
// Event-scoped from the caller's session, so a tenant belonging to another
// event returns nothing at all rather than a refusal that reveals it exists.
func (s *Service) TenantVisitors(ctx context.Context, eventID, tenantID uuid.UUID, q LeaderboardRequest) ([]TenantVisitor, int64, error) {
	return s.repo.TenantVisitors(ctx, eventID, tenantID, LeaderboardQuery{
		Query: q.Query, Limit: q.Limit, Offset: q.Offset,
	})
}
