package points

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
)

// Service performs the interactions that move points.
type Service struct {
	pool    db.Beginner
	repo    *Repository
	tickets Tickets
	ranking Ranking
	log     *logger.Logger

	// proofs mints the short-lived read credentials the ledger's dispute path
	// needs (FR-094). Optional: an unconfigured store means proofs cannot be
	// read, which is reported as such rather than silently returning none —
	// "there is no proof" and "the store is down" call for different actions.
	proofs objectstore.Proofs

	// events resolves a published event for the visitor surface (spec 029),
	// through an adapter so this domain never imports the event domain.
	events EventProvider

	// visitorTokens signs and checks the visitor token, and derives the opaque
	// leaderboard entry id (spec 029). Never nil: without a secret it refuses to
	// mint or verify but still derives ids, so the public board keeps working.
	visitorTokens *VisitorTokens
	// platform is Manjo's own account and name, from the environment (FR-080).
	platform Platform

	// boards fans one public-board read per change out to every public stream
	// on an event (spec 029 research R9).
	boards *boardBroadcaster

	// live fans the "ranking moved" signal out to open SSE streams (FR-176).
	// In-process by constitutional constraint — see LiveHub's own comment for
	// what that costs and when it stops being true.
	live *LiveHub

	// telemetry reports how the cached projection is keeping up. An interface
	// declared here and satisfied in cmd/api, so this domain does not import
	// pkg/observability — no domain does, and keeping it that way is what stops
	// "add a metric" from becoming a reason to import anything.
	//
	// Nil is permitted and means no metrics, never a nil dereference: a missing
	// registry must not be able to fail a sale.
	telemetry Telemetry
}

// Telemetry is what this domain reports about itself.
//
// Two things, and both exist because Principle VII makes the cache fail-open: a
// projection that has silently stopped tracking looks exactly like one that is
// working. The ledger stays right either way, so nothing visibly breaks — the
// leaderboard just drifts, and nobody finds out until a visitor disputes a rank.
type Telemetry interface {
	// ObserveProjection records how long a committed entry took to reach the
	// cache.
	ObserveProjection(d time.Duration)
	// ProjectionFailed records a cached total that could not be updated at all.
	ProjectionFailed()
	// ObserveReconciliation records what a reconciliation pass compared and how
	// much of it disagreed.
	ObserveReconciliation(checked, drifted int)
	// ObserveStorySubmission counts one mission claim by outcome — `credited`,
	// or the code of the refusal (spec 029 research R23). Bounded labels only:
	// no event, no email, no link.
	ObserveStorySubmission(outcome string)
}

// WithTelemetry attaches the metrics reporter. Optional, like the cache itself.
func (s *Service) WithTelemetry(t Telemetry) *Service {
	s.telemetry = t
	return s
}

// WithProofs attaches the object store for the staff read-back path.
//
// A separate call rather than a constructor parameter, matching WithPoints on
// the auth service: the store is built beside the handler, later than this
// service, and threading it through the constructor would force an ordering
// neither requires.
func (s *Service) WithProofs(p objectstore.Proofs) *Service {
	s.proofs = p
	return s
}

// Ranking is the cached per-email total this domain updates after a commit.
// An interface so the domain never sees a Redis client, and so the disabled
// case is a substitution rather than a branch.
type Ranking interface {
	// Apply moves one email's total in ONE window's ranking, at the ledger
	// entry's OWN time. Nil bounds are the all-time ranking. It may fail freely:
	// the ledger has already committed, and the cache is rebuildable.
	//
	// Callers go through Service.project, which decides WHICH rankings an entry
	// belongs to. Calling this directly is how a path ends up moving one ranking
	// while the board reads another.
	Apply(ctx context.Context, eventID uuid.UUID, from, to *time.Time, email string, delta decimal.Decimal, occurredAt timeLike) error

	// Admit adds a visitor the gate admitted to ONE window's ranking, on zero,
	// at the moment of admission — whatever that window's dates, because the
	// window decides which points count and never who is on the board
	// (Constitution v9.0.0, spec 029 FR-008). It never moves a member already
	// there, and does nothing to a window nobody has built.
	//
	// Callers go through Service.RecordAdmission, for the reason Apply's callers
	// go through project.
	Admit(ctx context.Context, eventID uuid.UUID, from, to *time.Time, email string, admittedAt time.Time) error

	// Drop discards one window's ranking, so its next read rebuilds from the
	// ledger.
	Drop(ctx context.Context, eventID uuid.UUID, from, to *time.Time) error

	// Materialised reports whether a window has been BUILT, which is not the
	// same question as whether it is empty: a sorted set cannot be empty, so a
	// window with no qualifying movements leaves no key behind and looks
	// identical to one nobody has built. Without this the first award into an
	// empty window would materialise a ranking of one.
	Materialised(ctx context.Context, eventID uuid.UUID, from, to *time.Time) (bool, error)

	// Materialise replaces a window with a full rebuild from the ledger.
	Materialise(ctx context.Context, eventID uuid.UUID, from, to *time.Time, entries []RankedEmail) error

	// Top returns the highest scorers, already ranked.
	Top(ctx context.Context, eventID uuid.UUID, from, to *time.Time, limit int) ([]RankedEmail, error)

	// Page returns one slice of the ranking, ranked from the top. The
	// leaderboard TABLE is the only caller; the podium uses Top.
	Page(ctx context.Context, eventID uuid.UUID, from, to *time.Time, offset, limit int) ([]RankedEmail, error)

	// Count reports how many competitors the window holds, so the pager has a
	// total without reading every row.
	Count(ctx context.Context, eventID uuid.UUID, from, to *time.Time) (int64, error)

	// Rank returns one email's cached standing, and false when it has none.
	// Used by the reconciliation to detect drift before rebuilding.
	Rank(ctx context.Context, eventID uuid.UUID, from, to *time.Time, email string) (RankedEmail, bool, error)
}

// RankedEmail is one competitor as the ranking carries it, in both directions:
// derived from the ledger and read back from the cache.
type RankedEmail struct {
	Email  string
	Points decimal.Decimal
	// LastAt is when this email last scored inside the window — the tie-break
	// (FR-129), and the reason a bare score is not enough to order by.
	LastAt time.Time
}

// timeLike keeps this interface free of a time import in the domain's contract
// while still carrying the ledger entry's own timestamp.
type timeLike = interface{ UnixMicro() int64 }

// NewService builds the points service.
func NewService(pool db.Beginner, repo *Repository, tickets Tickets, ranking Ranking, log *logger.Logger) *Service {
	s := &Service{
		pool: pool, repo: repo, tickets: tickets, ranking: ranking, log: log,
		visitorTokens: NewVisitorTokens(""),
		// One hub per service, constructed here rather than injected: it holds
		// no configuration, and nothing outside this domain publishes to it. A
		// caller that wants to LISTEN asks through Live().
		live: NewLiveHub(),
	}
	s.boards = newBoardBroadcaster(s)
	return s
}

// ResolveTicket answers the one question a till needs: is this a real ticket at
// this event, and who does it belong to.
//
// ─────────────────────────────────────────────────────────────────────────────
// DELIBERATELY NARROWER THAN THE GATE'S QUESTION (FR-076, A-07).
//
// The ticket domain's own validation weighs an admission window and answers
// five outcomes. This answers two, and IGNORES the window on purpose: a visitor
// buying a drink on the wrong day is still a customer, and a till that refused
// them would be enforcing the door's rules where they do not apply. It is not a
// redefinition of validation — it is a different question that happens to start
// from the same scan.
// ─────────────────────────────────────────────────────────────────────────────
//
// It is scoped to the caller's event. A ticket from another event resolves to
// nothing at all, with no hint that it exists elsewhere.
func (s *Service) ResolveTicket(ctx context.Context, eventID uuid.UUID, rawCode string) (TicketHolder, error) {
	holder, err := s.tickets.HolderOf(ctx, rawCode)
	if errors.Is(err, ErrTicketNotFound) {
		return TicketHolder{}, apperr.NotFound(apperr.CodeTicketNotFound, "That ticket was not recognised.")
	}
	if err != nil {
		return TicketHolder{}, err
	}
	if holder.EventID != eventID {
		// Same answer as an unknown code. Distinguishing them would tell a
		// cashier that a ticket exists at an event they have no business
		// knowing about.
		return TicketHolder{}, apperr.NotFound(apperr.CodeTicketNotFound, "That ticket was not recognised.")
	}

	/*
	   The leaderboard window, BETWEEN the lookup and admission (spec 028 FR-275).

	   After the lookup, so a code that is not a ticket for this event is still
	   "not recognised" whatever the window's state (FR-078, FR-142) — checking
	   the window first would answer a QR from a cereal box with "points have
	   closed". Before admission, because a closed window is true for every
	   visitor, and "send them to the gate first" is a useless instruction once
	   nobody can earn.

	   THIS IS A READ THE SCAN ONCE GAVE UP. `handler.go` records dropping the
	   settings read from the hottest operator path when the minimum amount was
	   withdrawn. This one is a primary-key read, and it is what refusing at the
	   SCAN costs — do not remove it for the same reason a second time. The write
	   paths re-check inside their transactions; this one is advisory, so an
	   operator is never shown a form over a visitor who cannot earn.
	*/
	window, err := s.repo.LeaderboardWindowState(ctx, eventID)
	if err != nil {
		return TicketHolder{}, err
	}
	if err := requireLeaderboardOpen(window); err != nil {
		return TicketHolder{}, err
	}

	if err := requireAdmitted(holder); err != nil {
		return TicketHolder{}, err
	}

	// The balance keys on this, and a ticket with no holder address still needs
	// somewhere for its points to go.
	holder.Email = KeyFor(holder)

	return holder, nil
}

// Live exposes the hub so a stream handler can subscribe. Publishing stays
// inside this domain — nothing outside it knows when the ranking moved.
func (s *Service) Live() *LiveHub { return s.live }

// announce tells every open stream on an event that its ranking moved.
//
// ALWAYS called from inside db.AfterCommit, never from inside the transaction.
// The signal must describe a DURABLE write — a stream woken by a sale that then
// rolled back would re-read and find nothing, and the leaderboard would appear
// to flicker for no reason. It is also a fan-out to arbitrarily many readers,
// which is exactly the shape Principle IV keeps out of a transaction.
//
// Pass the email whose standing moved (spec 029): a visitor watching the public
// board learns their own total changed from it. No email means everyone's may
// have, which every identified viewer then re-reads.
func (s *Service) announce(eventID uuid.UUID, emails ...string) {
	if s.live == nil {
		return
	}
	s.live.Publish(eventID, emails...)
}

// requireAdmitted refuses a ticket that has not been through the gate.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE ORDER OF THE EVENING IS A RULE, NOT A CONVENTION (spec 027, FR-170).
//
// 1. a gate keeper admits the holder    2. the holder earns points
//
// Until migration 000026 nothing expressed that. The till and the booth
// resolved a ticket and never looked at its status, so a code that had never
// been presented at the entrance — screenshotted from a confirmation email,
// forwarded, or simply belonging to someone still outside — bought points at
// full value. The leaderboard is the prize, so that is the whole attack.
//
// It is deliberately NOT the gate's five-outcome validation (see ResolveTicket
// above): this asks one thing, and asks it of both the till and the booth so
// there is exactly one sentence describing the rule and one place to change it.
// A REVOKED ticket is refused by the same branch and told the same thing — the
// visitor's next step is identical, and spelling out that a ticket was
// withdrawn is the gate's business to explain, at the gate.
//
// It is now the ONLY gate on earning. A visitor-blocking gate sat beside it
// briefly on 2026-09-04 and was withdrawn the same day.
// ─────────────────────────────────────────────────────────────────────────────
func requireAdmitted(holder TicketHolder) error {
	if holder.Admitted {
		return nil
	}
	return apperr.Conflict(apperr.CodeTicketNotAdmitted,
		"This ticket has not been scanned at the entrance yet. Please check in at the gate first.")
}

// requireLeaderboardOpen refuses a credit outside the event's leaderboard
// window (spec 028 FR-275).
//
// The window's state is PostgreSQL's answer, not a comparison made here — see
// LeaderboardWindowState for why. Both refusals carry the window in the
// envelope's `data`, so a surface can name it without parsing this message.
//
// It gates the till and the booth ONLY. An admin adjustment after close is
// permitted by decision (2026-09-10): it moves the balance at its own time and
// not the ranking. That is why this lives beside requireAdmitted and never in
// Repository.Credit, which Adjust shares.
func requireLeaderboardOpen(window EarningWindow) error {
	data := map[string]any{"from": window.From, "to": window.To}
	switch {
	case window.NotYetOpen:
		return apperr.Conflict(apperr.CodeLeaderboardNotOpen,
			"Points can't be earned at this event yet.").WithData(data)
	case window.Closed:
		return apperr.Conflict(apperr.CodeLeaderboardClosed,
			"Points can no longer be earned at this event.").WithData(data)
	default:
		return nil
	}
}

// SaleRequest is what a till submits.
type SaleRequest struct {
	EventID  uuid.UUID
	TenantID uuid.UUID
	Cashier  uuid.UUID

	TicketCode string

	// Amount is validated, converted, and then GONE. It is a field on the
	// request and on nothing that outlives this call.
	Amount decimal.Decimal

	// ProofUploads are ids of intent rows whose objects have landed.
	ProofUploads []uuid.UUID
	ProofSize    *int64
}

// SaleResult is what the till is told back. Note what is absent: the amount.
type SaleResult struct {
	TransactionID uuid.UUID
	Entry         Entry
	Visitor       TicketHolder
	PointsAwarded decimal.Decimal
	BalanceAfter  decimal.Decimal
}

// RecordSale is the whole tenant interaction: resolve, price, write, credit.
//
// ## What is inside the transaction, and what is deliberately outside
//
// INSIDE: the transaction row, the balance move, the ledger entry, and the
// claim on the proof uploads. All four or none — a sale that credited points
// but lost its proof, or a proof attached to a sale that rolled back, are both
// states the audit trail must never be able to reach.
//
// OUTSIDE, and after the commit: the cached ranking. Principles IV, VII and XI
// all forbid a network call between BEGIN and COMMIT, because the row lock on
// the balance would then be held across a Redis round trip and every concurrent
// buyer would serialise behind it. `db.AfterCommit` is how that is expressed
// rather than remembered.
func (s *Service) RecordSale(ctx context.Context, req SaleRequest) (SaleResult, error) {
	// A DATA-VALIDITY REFUSAL, NOT A BUSINESS FLOOR (FR-080, revised).
	//
	// There is no minimum transaction any more (FR-068, withdrawn): the tenant
	// rule already expresses any floor an organiser wants — MULTIPLY pays
	// nothing below one step, and a CONDITIONS threshold IS a floor, written
	// where a reader can see it. A separate scalar was a second way to say the
	// same thing, and the two could disagree.
	//
	// So ANY POSITIVE AMOUNT IS ACCEPTED, however small, and priced by the rule.
	// Rp1 is a sale; it simply earns nothing, and FR-087 records it with a
	// zero-delta ledger entry because the sale happened.
	//
	// It sits FIRST, before the ticket lookup, because it needs nothing: a
	// malformed amount is refusable without touching the database.
	if req.Amount.LessThanOrEqual(decimal.Zero) {
		return SaleResult{}, apperr.BadRequest(apperr.CodeValidation,
			"Enter a transaction amount greater than zero.")
	}

	holder, err := s.ResolveTicket(ctx, req.EventID, req.TicketCode)
	if err != nil {
		return SaleResult{}, err
	}

	settings, err := s.repo.Settings(ctx, req.EventID)
	if err != nil {
		return SaleResult{}, err
	}

	// Priced HERE, before the transaction opens below. Principles IV, VII and XI
	// each forbid extra work between BEGIN and COMMIT, and resolving the rule is
	// exactly the kind that would sit under the balance row lock. Do not move
	// this call inside `db.InTx`.
	awarded := settings.PointsFor(req.Amount)
	appliedStep, appliedPerStep := settings.appliedMultiplyRule()

	var result SaleResult
	err = db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		// THE AUTHORITATIVE WINDOW CHECK, and it is the FIRST statement here on
		// purpose (spec 028 FR-275). `now()` inside this transaction is the very
		// instant the ledger entry below receives as `created_at`, so an entry
		// this admits is an entry the ranking counts. First, because it takes no
		// lock: it precedes every statement that does, so it lengthens no lock
		// hold — the rule the note above the pricing call protects. A refusal
		// rolls everything back, uploads unclaimed included.
		window, err := repo.LeaderboardWindowState(txCtx, req.EventID)
		if err != nil {
			return err
		}
		if err := requireLeaderboardOpen(window); err != nil {
			return err
		}

		// The amount is stored on the transaction and NOT carried into the
		// ledger entry below: the ledger is a points record (FR-104), and the
		// admin's screen reads the ledger.
		transactionID, err := repo.RecordTenantSale(
			txCtx, req.EventID, req.TenantID, holder.TicketID, req.Cashier, req.Amount, awarded)
		if err != nil {
			return err
		}

		if len(req.ProofUploads) > 0 {
			claimed, err := repo.ConsumeProofs(txCtx, transactionID, req.ProofUploads, req.ProofSize)
			if err != nil {
				return err
			}
			// A mismatch means an id belonged to someone else's upload or was
			// already consumed. Refusing rolls the whole sale back, which is
			// the honest outcome: the alternative records a sale whose evidence
			// is not what the cashier attached.
			if int(claimed) != len(req.ProofUploads) {
				return apperr.BadRequest(apperr.CodeValidation,
					"One of the attached documents could not be used. Please attach it again.")
			}
		}

		entry, err := repo.Credit(txCtx, Entry{
			EventID:              req.EventID,
			Email:                holder.Email,
			TicketID:             &holder.TicketID,
			Source:               SourceTenantSale,
			TenantID:             &req.TenantID,
			Delta:                awarded,
			CreatedBy:            &req.Cashier,
			TransactionID:        &transactionID,
			AppliedStepAmount:    appliedStep,
			AppliedPointsPerStep: appliedPerStep,
		}, holder.Name)
		if err != nil {
			return err
		}

		result = SaleResult{
			TransactionID: transactionID,
			Entry:         entry,
			Visitor:       holder,
			PointsAwarded: awarded,
			BalanceAfter:  entry.BalanceAfter,
		}

		// Registered here, run after COMMIT with the transaction marker
		// cleared. A failure is logged and swallowed: the points are already
		// durable, the cached total is rebuildable from the ledger, and
		// Principle XI requires awarding to succeed with the cache unreachable.
		db.AfterCommit(txCtx, func(afterCtx context.Context) {
			if err := s.project(afterCtx, req.EventID, LeaderboardWindow{From: window.From, To: window.To}, holder.Email, awarded, entry.CreatedAt); err != nil {
				s.log.WarnContext(afterCtx, "cached total not updated; the ledger is unaffected",
					"event_id", req.EventID.String(), "error", err.Error())
				s.projectionFailed()
				return
			}
			// Measured from the entry's own timestamp, not from a mark taken
			// when this closure started: the lag that matters is how stale the
			// leaderboard was, which begins when the row committed.
			s.observeProjection(entry.CreatedAt)
		})
		// Registered SEPARATELY from the cache update above, so a Redis failure
		// cannot stop the stream firing: a leaderboard read is authoritative
		// from the ledger either way (FR-136), and a browser that re-reads after
		// a cache miss still gets the right answer, only slower.
		db.AfterCommit(txCtx, func(context.Context) { s.announce(req.EventID, holder.Email) })
		return nil
	})
	if err != nil {
		return SaleResult{}, err
	}
	return result, nil
}

// AwardView is what a booth operator is shown after a scan (FR-097).
//
// It carries the ticket's validity AND the booth's remaining allowance as two
// separate facts, because they are two separate facts. At the limit the ticket
// is still valid — the operator needs to know the visitor is legitimate; only
// the award is refused (FR-100).
type AwardView struct {
	Visitor TicketHolder
	Booth   BoothAward

	// AlreadyAwarded is this booth's count for this ticket; GamesPlayed is the
	// ticket's total across every booth. Both derive from the same claim rows,
	// so they cannot disagree — there is no stored per-ticket counter to drift.
	AlreadyAwarded int32
	GamesPlayed    int64
}

// ResolveForAward answers a booth operator's scan.
//
// It reads the allowance but decides nothing from it. Whether another award is
// permitted is settled by the database at claim time, and a decision taken here
// would be a read-then-write that looks correct in every sequential test and
// loses every race (research.md decision 3).
func (s *Service) ResolveForAward(ctx context.Context, eventID, boothID uuid.UUID, rawCode string) (AwardView, error) {
	holder, err := s.ResolveTicket(ctx, eventID, rawCode)
	if err != nil {
		return AwardView{}, err
	}

	booth, err := s.repo.BoothConfig(ctx, boothID)
	if err != nil {
		return AwardView{}, err
	}
	// A booth belonging to another event is not reported as belonging to
	// another event. Same refusal as an unknown booth, for the reason FR-029
	// gives: distinguishing them makes a 403 an existence oracle.
	if booth.EventID != eventID {
		return AwardView{}, apperr.New(http.StatusForbidden, apperr.CodeForbidden,
			"This booth is not available to you.")
	}

	// The count shown beside the limit must be scoped the same way the limit is
	// enforced, or "1 of 1" tells an operator the allowance is spent when
	// today's is untouched.
	periodStart, err := PeriodStart(booth.Period, time.Now())
	if err != nil {
		return AwardView{}, err
	}
	awarded, err := s.repo.AwardedAtBooth(ctx, boothID, holder.TicketID, periodStart)
	if err != nil {
		return AwardView{}, err
	}
	played, err := s.repo.GamesPlayed(ctx, holder.TicketID)
	if err != nil {
		return AwardView{}, err
	}

	return AwardView{Visitor: holder, Booth: booth, AlreadyAwarded: awarded, GamesPlayed: played}, nil
}

// AwardRequest is a booth award. Note everything it does NOT carry: no amount,
// no points override, no file (FR-097). The value comes from the booth's own
// configuration, so an operator cannot decide what a visitor is worth.
type AwardRequest struct {
	EventID  uuid.UUID
	BoothID  uuid.UUID
	Operator uuid.UUID
	TicketID uuid.UUID
}

// AwardResult is what the operator is told back.
type AwardResult struct {
	Entry          Entry
	Visitor        TicketHolder
	Booth          BoothAward
	PointsAwarded  decimal.Decimal
	BalanceAfter   decimal.Decimal
	AlreadyAwarded int32
	GamesPlayed    int64
}

// AwardPoints credits this booth's fixed award to a scanned ticket.
//
// ## The claim and the credit are one transaction, and the order matters
//
// The claim goes FIRST. It is the only thing that can refuse, and it refuses by
// matching no row — so taking it first means a refused award has written
// nothing at all, which is what FR-100's "no ledger entry written" requires. If
// anything after it fails, the rollback returns the allowance too: a claim
// consumed with no ledger entry would silently eat a visitor's one go at a
// booth, and nothing would report it.
//
// ## What is deliberately outside the transaction
//
// The cached ranking, applied after commit through db.AfterCommit. A Redis
// round trip between BEGIN and COMMIT would hold the balance row lock across a
// network call and serialise every concurrent operator (Principles IV and VII).
func (s *Service) AwardPoints(ctx context.Context, req AwardRequest) (AwardResult, error) {
	holder, err := s.tickets.HolderByID(ctx, req.TicketID)
	if errors.Is(err, ErrTicketNotFound) {
		return AwardResult{}, apperr.NotFound(apperr.CodeTicketNotFound, "That ticket was not recognised.")
	}
	if err != nil {
		return AwardResult{}, err
	}
	if holder.EventID != req.EventID {
		return AwardResult{}, apperr.NotFound(apperr.CodeTicketNotFound, "That ticket was not recognised.")
	}
	// Before the claim, and so before anything is written. A booth award's
	// claim row is the visitor's one go at that booth (FR-100); taking it and
	// then refusing would spend an allowance on a visitor who earned nothing.
	if err := requireAdmitted(holder); err != nil {
		return AwardResult{}, err
	}
	holder.Email = KeyFor(holder)

	booth, err := s.repo.BoothConfig(ctx, req.BoothID)
	if err != nil {
		return AwardResult{}, err
	}
	if booth.EventID != req.EventID {
		return AwardResult{}, apperr.New(http.StatusForbidden, apperr.CodeForbidden,
			"This booth is not available to you.")
	}
	// A deactivated booth awards nothing. Checked here rather than folded into
	// the claim: "this booth is closed" and "your allowance is spent" are
	// different things to be told, and one statement could only say one of them.
	if !booth.IsActive {
		return AwardResult{}, apperr.Conflict(apperr.CodeForbidden,
			"This booth is not currently awarding points.")
	}

	// Which period this award falls in, decided ONCE and outside the
	// transaction. Computing it inside would mean a claim and its count could
	// land either side of midnight; computing it twice would mean the guard and
	// the receipt disagreed about which day it was.
	periodStart, err := PeriodStart(booth.Period, time.Now())
	if err != nil {
		return AwardResult{}, err
	}

	var result AwardResult
	err = db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		// The window, FIRST and inside the transaction (spec 028 FR-275), for the
		// reasons RecordSale gives — and one more that is the booth's own: it
		// precedes the claim below, so a refused award cannot have spent the
		// visitor's allowance. (A rollback would return it anyway; checking first
		// means there is nothing to return.)
		window, err := repo.LeaderboardWindowState(txCtx, req.EventID)
		if err != nil {
			return err
		}
		if err := requireLeaderboardOpen(window); err != nil {
			return err
		}

		awarded, err := repo.ClaimBoothAward(txCtx, req.BoothID, holder.TicketID, periodStart, booth.Limit)
		if err != nil {
			return err
		}

		entry, err := repo.Credit(txCtx, Entry{
			EventID:   req.EventID,
			Email:     holder.Email,
			TicketID:  &holder.TicketID,
			Source:    SourceBoothAward,
			BoothID:   &req.BoothID,
			Delta:     booth.Points,
			CreatedBy: &req.Operator,
			// AppliedStepAmount and AppliedPointsPerStep stay unset on purpose: a
			// booth award applies no per-amount rule, and recording one would
			// claim an arithmetic that never happened.
		}, holder.Name)
		if err != nil {
			return err
		}

		played, err := repo.GamesPlayed(txCtx, holder.TicketID)
		if err != nil {
			return err
		}

		result = AwardResult{
			Entry:          entry,
			Visitor:        holder,
			Booth:          booth,
			PointsAwarded:  booth.Points,
			BalanceAfter:   entry.BalanceAfter,
			AlreadyAwarded: awarded,
			GamesPlayed:    played,
		}

		db.AfterCommit(txCtx, func(afterCtx context.Context) {
			if err := s.project(afterCtx, req.EventID, LeaderboardWindow{From: window.From, To: window.To}, holder.Email, booth.Points, entry.CreatedAt); err != nil {
				s.log.WarnContext(afterCtx, "cached total not updated; the ledger is unaffected",
					"event_id", req.EventID.String(), "error", err.Error())
				s.projectionFailed()
				return
			}
			s.observeProjection(entry.CreatedAt)
		})
		// The award path needs its own, for the same reason: a Redis failure
		// must not stop the stream firing.
		db.AfterCommit(txCtx, func(context.Context) { s.announce(req.EventID, holder.Email) })
		return nil
	})
	if errors.Is(err, ErrAwardLimitReached) {
		// 409, naming the limit. Not a 404 and not a 403: the ticket is valid and
		// the operator is entitled — this booth's allowance for this ticket is
		// simply spent, and an operator told "invalid ticket" would turn a
		// legitimate visitor away.
		return AwardResult{}, apperr.Conflict(apperr.CodeAwardLimitReached,
			awardLimitMessage(booth))
	}
	if err != nil {
		return AwardResult{}, err
	}
	return result, nil
}

// awardLimitMessage names the limit rather than merely reporting a refusal, so
// the operator can explain it to the person in front of them.
func awardLimitMessage(booth BoothAward) string {
	if booth.Limit == nil {
		// Unreachable by construction — an unlimited booth cannot refuse — but
		// stated rather than left to produce "at most <nil> time(s)" if the guard
		// and this message ever drift apart.
		return "This ticket cannot be awarded again at this booth."
	}

	// FR-100: the message names the limit AND its period. "5 today" and "5" are
	// different sentences to the person hearing them — one says come back
	// tomorrow, the other says never.
	when := DescribePeriod(booth.Period)
	if *booth.Limit == 1 {
		return fmt.Sprintf("%s has already awarded this ticket %s. Each ticket may be awarded once %s.",
			booth.Name, when, when)
	}
	return fmt.Sprintf("%s has already awarded this ticket %d times %s, which is its limit.",
		booth.Name, *booth.Limit, when)
}

// observeProjection reports how long a committed entry took to reach the cache.
//
// A helper rather than an inline call because there are three award paths and
// they must measure the same interval. Two of them measuring from `time.Now()`
// at the top of the closure and one from the entry would produce a histogram
// that mixes two different quantities and reads as neither.
func (s *Service) observeProjection(committedAt time.Time) {
	if s.telemetry == nil {
		return
	}
	s.telemetry.ObserveProjection(time.Since(committedAt))
}

func (s *Service) projectionFailed() {
	if s.telemetry == nil {
		return
	}
	s.telemetry.ProjectionFailed()
}

// project moves one committed ledger entry into every cached ranking a board
// can be reading (FR-132).
//
// ─────────────────────────────────────────────────────────────────────────────
// TWO RANKINGS WHEN A DURATION IS SET, AND MISSING EITHER ONE IS THE BUG.
//
// A board reads the ranking of the duration the event is set to, so that is
// the one an entry must reach. Until 2026-09-17 every path applied to the
// ALL-TIME ranking only, and an event with "Set Event Time" saved served a
// ranking that stopped moving the moment it was built — ten minutes of every
// sale, award, claim and adjustment missing from the console and the open
// board, while the ledger had all of them.
//
// The all-time ranking still receives every entry, because clearing the
// duration returns the board to it and it must not have missed anything in
// the meantime. With no duration set the two are the same key, so it is
// applied once — twice would count every point double.
//
// `window` is the one the crediting transaction read, so it describes the
// event as the entry committed. The cache itself drops an entry dated outside
// the window, and ignores a window nobody has built yet.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) project(ctx context.Context, eventID uuid.UUID, window LeaderboardWindow, email string, delta decimal.Decimal, at time.Time) error {
	err := s.ranking.Apply(ctx, eventID, nil, nil, email, delta, at)
	if window.From == nil && window.To == nil {
		return err
	}
	// Attempted even when the all-time apply failed: the two are independent
	// keys, and the one the board is reading is this one.
	return errors.Join(err, s.ranking.Apply(ctx, eventID, window.From, window.To, email, delta, at))
}
