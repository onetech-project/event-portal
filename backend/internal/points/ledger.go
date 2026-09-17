package points

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/internal/points/pointssql"
	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/objectstore"

	"github.com/jackc/pgx/v5"
)

// The admin's view of the ledger, and the one way to correct it (FR-108 to
// FR-114).

// LedgerFilter narrows the history. Every field is optional EXCEPT the event,
// which is not a field at all — it comes from the caller's session, so there is
// no way to ask for another event's ledger (FR-108, FR-109).
type LedgerFilter struct {
	Email    string
	TenantID *uuid.UUID
	BoothID  *uuid.UUID
	Source   string
	// Query is the free-text search: the visitor's HANDLE or ADDRESS, and
	// nothing else (spec 027 FR-174, FR-221). It matched the adjustment REASON
	// until 2026-09-10 and no longer does — a reason is prose with no column of
	// its own, and matching it made one box answer two questions. It is still
	// SHOWN, as the muted second line of the activity cell.
	//
	// Separate from Email, which is an EXACT filter a LINK sets when an admin
	// opens one visitor — collapsing them would make "ada@" mean two different
	// questions.
	Query  string
	Limit  int32
	Offset int32
}

// LedgerRow is one movement as the history shows it.
type LedgerRow struct {
	ID    uuid.UUID
	Email string
	// Username is the visitor's display handle, shown beside the address that
	// keys the balance (FR-221). EMPTY for an address with no attendee row —
	// a handle that was never chosen, not an error.
	Username string
	Source   string
	Delta    decimal.Decimal
	Balance  decimal.Decimal
	Reason   string
	// Author is the staff user's display name, or nil for a VISITOR_SUBMISSION,
	// whose author is the visitor the row already names (spec 029).
	Author   *string
	At       time.Time
	TicketID *uuid.UUID

	// TenantName and BoothName say WHERE a movement came from, which an id
	// cannot. Empty for an adjustment, which came from neither.
	TenantName string
	BoothName  string

	// AppliedStepAmount and AppliedPointsPerStep are the rule IN FORCE when the
	// figure was produced (FR-104). Without them the arithmetic becomes
	// unverifiable the moment an admin edits the configuration — which is
	// exactly when a dispute gets raised.
	AppliedStepAmount    *decimal.Decimal
	AppliedPointsPerStep *decimal.Decimal

	// There is NO HasProof field, and that is a decision rather than an
	// omission (FR-221, 2026-09-10). It existed to say whether a per-row proof
	// CONTROL should be offered, and Visitor History became read-only: the
	// proof is opened from the tenant Overview instead, through the same
	// `/admin/ledger/:id/proofs` route and the same on-demand credential mint
	// (FR-094). A boolean answering a question no caller asks any more is how
	// the next reader concludes the affordance is still here.
	//
	// Balance is KEPT though this screen stopped rendering it: it is a ledger
	// FACT (FR-104) and the reconciliation anchor (FR-106), not a switch
	// describing a control. Remove the field that implies a control; keep the
	// field that states a fact (research Decision 15).

	// There is NO amount field, and none can be added: the figure was discarded
	// before the transaction row existed (FR-090). A dispute is settled by the
	// proof image, not by arithmetic against a stored sum (A-28).
}

// Ledger reads an event's history, newest first.
func (s *Service) Ledger(ctx context.Context, eventID uuid.UUID, f LedgerFilter) ([]LedgerRow, int64, error) {
	if f.Limit <= 0 {
		f.Limit = 50
	}

	rows, err := s.repo.queries.ListEventLedger(ctx, pointssql.ListEventLedgerParams{
		EventID:   eventID,
		Email:     optional(CanonicalEmail(f.Email)),
		TenantID:  nullUUID(f.TenantID),
		BoothID:   nullUUID(f.BoothID),
		Source:    optional(f.Source),
		Query:     searchNeedle(f.Query),
		RowLimit:  f.Limit,
		RowOffset: f.Offset,
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list ledger: %w", err)
	}

	total, err := s.repo.queries.CountEventLedger(ctx, pointssql.CountEventLedgerParams{
		EventID:  eventID,
		Email:    optional(CanonicalEmail(f.Email)),
		TenantID: nullUUID(f.TenantID),
		BoothID:  nullUUID(f.BoothID),
		Source:   optional(f.Source),
		Query:    searchNeedle(f.Query),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("count ledger: %w", err)
	}

	out := make([]LedgerRow, 0, len(rows))
	for _, row := range rows {
		out = append(out, LedgerRow{
			ID: row.ID, Email: row.Email, Source: row.Source,
			Delta: row.Delta, Balance: row.BalanceAfter,
			Reason: strv(row.Reason), Author: row.CreatedByName, At: row.CreatedAt,
			TicketID:   refOf(row.TicketID),
			TenantName: strv(row.TenantName), BoothName: strv(row.BoothName),
			AppliedStepAmount:    nullableDecimal(row.AppliedStepAmount),
			AppliedPointsPerStep: nullableDecimal(row.AppliedPointsPerStep),
			Username:             row.Username,
		})
	}
	return out, total, nil
}

// AdjustRequest is an admin's correction.
type AdjustRequest struct {
	EventID uuid.UUID
	Admin   uuid.UUID

	// Email is the target. An adjustment targets an ADDRESS, never a ticket:
	// the balance keys on (event, email), so correcting a person means naming
	// the person (FR-114, A-34).
	Email string

	// Delta is signed and unrestricted — any amount, either direction, no cap
	// and no approval (FR-110). The control is accountability, not restriction:
	// every adjustment is an entry naming its author.
	Delta decimal.Decimal

	// Reason is REQUIRED free text, stored and displayed (FR-111, amended
	// 2026-09-10 — FR-223). It said "optional" until then.
	//
	// Enforced at the HANDLER, where the trimming happens, rather than by a
	// NOT NULL column: entries written before the amendment legitimately carry
	// none, and a backfill would put a sentence nobody wrote into the record
	// Principle XI exists to protect.
	Reason string
}

// Adjust writes an admin correction as an ordinary ledger entry.
//
// ─────────────────────────────────────────────────────────────────────────────
// IT IS A NEW ENTRY, NEVER AN EDIT (FR-112).
//
// Nothing here alters, reverses or deletes the entry that caused the problem.
// The table refuses UPDATE and DELETE by trigger, so this is not a discipline
// the code could quietly drop — a correction is a compensating movement, and
// the mistake stays visible beside it.
//
// It counts toward the leaderboard on exactly the same terms as any other entry,
// by its own timestamp (FR-113), so an admin correcting a mis-keyed award
// corrects the ranking too.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) Adjust(ctx context.Context, req AdjustRequest) (Entry, error) {
	email := CanonicalEmail(req.Email)
	if email == "" {
		return Entry{}, apperr.BadRequest(apperr.CodeValidation, "Name the visitor's email address.").
			WithData(map[string]string{"email": "Name the visitor's email address."})
	}

	// An adjustment of zero changes nothing and would leave an entry claiming a
	// movement that never happened. Refused HERE rather than at the handler
	// (moved 2026-09-10): a service-level test wrote one straight past the HTTP
	// guard, which is the same gap the reason check below was written to avoid.
	//
	// This is NOT a cap. FR-110's magnitude and sign stay unrestricted.
	if req.Delta.IsZero() {
		return Entry{}, apperr.BadRequest(apperr.CodeValidation,
			"An adjustment of zero changes nothing.").
			WithData(map[string]string{"delta": "An adjustment of zero changes nothing."})
	}

	// FR-111 as amended 2026-09-10 (FR-223): a reason is REQUIRED.
	//
	// HERE rather than in the handler, so the rule belongs to the DOMAIN and not
	// to one caller. An adjustment is the only movement in the ledger built from
	// nothing but an admin's judgement — a sale has its transaction, a booth
	// award has its booth, and this has only the sentence somebody typed.
	// Enforcing it at the HTTP edge would leave every other caller free to write
	// an unexplained correction.
	//
	// TRIMMED before the test and trimmed when stored: a space is not a reason,
	// and leading whitespace would otherwise decide how the text reads on
	// Visitor History's second line.
	//
	// NOT a `NOT NULL` column. Entries written before this amendment legitimately
	// carry no reason, and a backfill would put a sentence nobody wrote into the
	// record Principle XI exists to protect.
	req.Reason = strings.TrimSpace(req.Reason)
	if req.Reason == "" {
		return Entry{}, apperr.BadRequest(apperr.CodeValidation,
			"Say why this adjustment was made.").
			WithData(map[string]string{"reason": "Say why this adjustment was made."})
	}

	// FR-114. A balance exists only for someone who attended, so adjusting an
	// address with no ticket would invent a balance — and a leaderboard
	// competitor — for a person who was never there.
	holds, err := s.tickets.HoldsTicketAt(ctx, req.EventID, email)
	if err != nil {
		return Entry{}, err
	}
	if !holds {
		return Entry{}, apperr.BadRequest(apperr.CodeValidation,
			"That address holds no ticket at this event, so it has no balance to adjust.").
			WithData(map[string]string{"email": "That address holds no ticket at this event, so it has no balance to adjust."})
	}

	var entry Entry
	err = db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		// The duration this entry is RANKED under (FR-132), read first because it
		// takes no lock. Deliberately not a refusal: an adjustment after the
		// window closes is permitted (see requireLeaderboardOpen), and the cache
		// files it by its own timestamp.
		window, err := repo.LeaderboardWindowState(txCtx, req.EventID)
		if err != nil {
			return err
		}

		// The same Credit the till and the booth use. One path, so an adjustment
		// cannot move a balance in a way an award could not — and so
		// `balance_after` comes from under the same row lock.
		written, err := repo.Credit(txCtx, Entry{
			EventID:   req.EventID,
			Email:     email,
			Source:    SourceAdminAdjustment,
			Delta:     req.Delta,
			CreatedBy: &req.Admin,
			Reason:    req.Reason,
			// TicketID, TenantID and BoothID stay unset: an adjustment is made
			// against a PERSON and through no organisation. AppliedStepAmount
			// likewise — it applies no per-amount rule, and recording one would
			// claim an arithmetic that never happened.
		}, "")
		if err != nil {
			return err
		}

		/*
			FR-110 as amended 2026-09-11 (FR-223): a deduction may not take a
			balance below zero.

			CHECKED ON THE RESULT, NOT THE PRECONDITION, and that is what makes it
			correct rather than merely usually correct. `Credit` derives
			`BalanceAfter` from `UpsertVisitorBalance … RETURNING balance`, under
			the row lock it takes — so this IS the post-write balance, and there is
			no window between reading a precondition and writing against it. A
			concurrent award or void cannot slip in, because it would have to wait
			for this lock.

			Returning an error rolls the transaction back, so the entry is never
			written. That is the shape A-31 prescribed — REFUSE at write time,
			never clamp a stored total — and it is why FR-106's invariant survives
			untouched: nothing is adjusted after the fact.

			"must not EXCEED": landing exactly on zero is allowed, which is the
			correction an organiser makes most often.
		*/
		if written.BalanceAfter.IsNegative() {
			return apperr.BadRequest(apperr.CodeValidation,
				"The number of points deducted must not exceed the current total points.").
				WithData(map[string]string{"delta": "The number of points deducted must not exceed the current total points."})
		}

		entry = written

		db.AfterCommit(txCtx, func(afterCtx context.Context) {
			if err := s.project(afterCtx, req.EventID, LeaderboardWindow{From: window.From, To: window.To}, email, req.Delta, written.CreatedAt); err != nil {
				s.log.WarnContext(afterCtx, "cached total not updated; the ledger is unaffected",
					"event_id", req.EventID.String(), "error", err.Error())
				s.projectionFailed()
				return
			}
			s.observeProjection(written.CreatedAt)
		})
		// Separately registered, for the same reason the sale and the award do
		// it: a Redis failure must not stop the stream firing.
		db.AfterCommit(txCtx, func(context.Context) { s.announce(req.EventID, email) })
		return nil
	})
	if err != nil {
		return Entry{}, err
	}
	return entry, nil
}

// TenantSales lists one tenant's live sales for an Admin's Overview (FR-180).
func (s *Service) TenantSales(ctx context.Context, eventID, tenantID uuid.UUID, q LeaderboardRequest) ([]TenantSale, int64, error) {
	return s.repo.TenantTransactions(ctx, eventID, tenantID, LeaderboardQuery{
		Query: q.Query, Limit: q.Limit, Offset: q.Offset,
	})
}

// BoothAwards reads one page of a booth's Activity tab (spec 027 FR-188).
//
// One row per award, newest first, with any already-reversed award absent. The
// rows are ledger entries: `booth_ticket_awards` is a per-period counter and
// could not produce one row per award even if it were asked to.
func (s *Service) BoothAwards(ctx context.Context, eventID, boothID uuid.UUID, q LeaderboardRequest) ([]GrantedAward, int64, error) {
	return s.repo.BoothAwards(ctx, eventID, boothID, LeaderboardQuery{
		Query: q.Query, Limit: q.Limit, Offset: q.Offset,
	})
}

// VoidSale reverses one tenant sale (spec 027 FR-184).
//
// ─────────────────────────────────────────────────────────────────────────────
// IT DELETES NOTHING. IT APPENDS.
//
// Principle XI: ledger entries are never updated and never deleted, and a
// correction MUST be a new compensating entry. So this writes an
// ADMIN_ADJUSTMENT for minus the points the sale awarded — already one of the
// four permitted sources, so no fifth is introduced — and stamps the sale.
// The original sale row and its original entry both survive; the balance falls
// because the two entries sum, which is the only way a balance may ever move.
//
// The order inside the transaction matters. The sale is LOCKED first, so a
// second admin pressing the same button waits rather than racing; the stamp
// carries `voided_at IS NULL` in its own WHERE, so even if the lock were lost
// the second write affects no rows and is refused. Two guards for one rule,
// because deducting twice what a sale awarded is not a mistake a visitor can
// see or an admin can undo.
//
// Everything with a network in it — the cached total, the live stream — happens
// AFTER the commit, per Principles IV and VII.
func (s *Service) VoidSale(ctx context.Context, req VoidRequest) error {
	return db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		// The duration the reversal is ranked under (FR-132), first because it
		// takes no lock. Not a refusal: a correction is permitted after close.
		window, err := repo.LeaderboardWindowState(txCtx, req.EventID)
		if err != nil {
			return err
		}

		sale, err := repo.LockSaleForVoid(txCtx, req.EventID, req.TenantID, req.SaleID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return apperr.NotFound(apperr.CodeNotFound,
					"That sale does not exist at this tenant.")
			}
			return err
		}
		if sale.AlreadyVoided {
			// A DIFFERENT answer from "no such sale", deliberately: an admin who
			// clicked twice needs to know the first click worked, not to go
			// looking for a sale that has been in front of them all along.
			return apperr.Conflict(apperr.CodeSaleAlreadyVoided,
				"That sale has already been voided. Its points were reversed then.")
		}

		affected, err := repo.MarkVoided(txCtx, req.EventID, req.TenantID, req.SaleID, req.Admin)
		if err != nil {
			return err
		}
		if affected == 0 {
			// The lock should make this unreachable. It is kept because the
			// alternative to a refusal here is a second compensating entry.
			return apperr.Conflict(apperr.CodeSaleAlreadyVoided,
				"That sale has already been voided. Its points were reversed then.")
		}

		delta := sale.Points.Neg()
		written, err := repo.Credit(txCtx, Entry{
			EventID: req.EventID,
			Email:   sale.Email,
			Source:  SourceAdminAdjustment,
			Delta:   delta,
			// The TICKET the sale came through is carried, because this entry is
			// about a specific sale rather than about a person in general — it is
			// the one thing distinguishing it from a free-hand adjustment when
			// somebody reads the ledger later. TenantID stays unset: the SOURCE
			// says admin adjustment, and claiming the tenant made this movement
			// would misattribute it to the merchant.
			TicketID:  &sale.TicketID,
			CreatedBy: &req.Admin,
			Reason:    "Sale voided by an event admin.",
		}, "")
		if err != nil {
			return err
		}

		db.AfterCommit(txCtx, func(afterCtx context.Context) {
			if err := s.project(afterCtx, req.EventID, LeaderboardWindow{From: window.From, To: window.To}, sale.Email, delta, written.CreatedAt); err != nil {
				s.log.WarnContext(afterCtx, "cached total not updated after a void; the ledger is unaffected",
					"event_id", req.EventID.String(), "error", err.Error())
				s.projectionFailed()
				return
			}
			s.observeProjection(written.CreatedAt)
		})
		db.AfterCommit(txCtx, func(context.Context) { s.announce(req.EventID, sale.Email) })
		return nil
	})
}

// ReverseBoothAward removes one booth award (spec 027 FR-186).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE SHAPE IS DELIBERATELY NOT VoidSale'S, AND THE DIFFERENCE IS THE POINT.
//
// A sale is a row, so VoidSale can lock it, read a flag and refuse the second
// attempt before writing anything. A booth award is a `visitor_point_ledger`
// entry — append-only, unstampable — plus a counter in `booth_ticket_awards`
// whose key holds no per-award identity. There is nothing to lock and no flag
// to read.
//
// So the refusal moves into the write. The compensating entry NAMES the entry
// it cancels, a partial unique index allows one reversal per entry, and a
// second attempt fails the INSERT with 23505. That is Principle XI's own rule —
// enforced by the database, never by a read-then-write in application code —
// applied to removal rather than to the award limit.
//
// TWO THINGS THIS MUST NOT DO, both easy to add by reflex:
//
//   - It must not touch `booth_ticket_awards`. Reversing points is not a claim
//     that the visitor never played. The per-ticket allowance stays spent and
//     games-played is unchanged, which is why a removed award does not make the
//     ticket awardable again at this booth.
//   - It must not name the booth on the correction. `source_scope` forces
//     booth_id NULL on every ADMIN_ADJUSTMENT, so the link back is the entry
//     being reversed and nothing else.
//
// Everything with a network in it happens AFTER the commit, per Principles IV
// and VII, and the two hooks stay separate so a Redis failure in the first
// cannot suppress the stream.
func (s *Service) ReverseBoothAward(ctx context.Context, req ReverseAwardRequest) error {
	return db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		// The duration the reversal is ranked under (FR-132), for VoidSale's
		// reasons.
		window, err := repo.LeaderboardWindowState(txCtx, req.EventID)
		if err != nil {
			return err
		}

		award, err := repo.BoothAwardForReversal(txCtx, req.EventID, req.BoothID, req.EntryID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return apperr.NotFound(apperr.CodeNotFound,
					"That award does not exist at this booth.")
			}
			return err
		}

		delta := award.Points.Neg()
		written, err := repo.Credit(txCtx, Entry{
			EventID: req.EventID,
			Email:   award.Email,
			Source:  SourceAdminAdjustment,
			Delta:   delta,
			// The ticket the award came through, carried for the same reason a
			// void carries it: this correction is about one interaction rather
			// than about a person in general. BoothID stays unset because the
			// source-scope CHECK requires it to be, not because it would be
			// unhelpful.
			TicketID:  award.TicketID,
			CreatedBy: &req.Admin,
			Reverses:  &award.ID,
			Reason:    "Booth award removed by an event admin.",
		}, "")
		if err != nil {
			if isUniqueViolation(err) {
				// The index refused it, which is the answer rather than a fault.
				// A DIFFERENT sentence from "no such award", deliberately: an
				// admin who clicked twice needs to know the first click worked.
				return apperr.Conflict(apperr.CodeAwardAlreadyReversed,
					"That award has already been removed. Its points were deducted then.")
			}
			return err
		}

		db.AfterCommit(txCtx, func(afterCtx context.Context) {
			if err := s.project(afterCtx, req.EventID, LeaderboardWindow{From: window.From, To: window.To}, award.Email, delta, written.CreatedAt); err != nil {
				s.log.WarnContext(afterCtx, "cached total not updated after an award removal; the ledger is unaffected",
					"event_id", req.EventID.String(), "error", err.Error())
				s.projectionFailed()
				return
			}
			s.observeProjection(written.CreatedAt)
		})
		db.AfterCommit(txCtx, func(context.Context) { s.announce(req.EventID, award.Email) })
		return nil
	})
}

// ProofView is a short-lived link to one stored proof.
type ProofView struct {
	ID          uuid.UUID
	URL         string
	ContentType string
}

// ProofsFor mints short-lived read credentials for one entry's proofs (FR-094).
//
// The entry is resolved BY EVENT in the statement, so a credential cannot be
// minted for a proof belonging to another event — the scope is a WHERE clause
// rather than a check the handler remembers.
//
// The URLs are deliberately not cached and not stored. A presigned read is
// time-limited by design, and a stored one is a permanent public address for a
// private object, which is precisely what FR-094 forbids.
func (s *Service) ProofsFor(ctx context.Context, eventID, entryID uuid.UUID, ttl time.Duration) ([]ProofView, error) {
	rows, err := s.repo.queries.ProofsForEntry(ctx, pointssql.ProofsForEntryParams{
		ID: entryID, EventID: eventID,
	})
	if err != nil {
		return nil, fmt.Errorf("read proofs for entry: %w", err)
	}

	out := make([]ProofView, 0, len(rows))
	for _, row := range rows {
		url, err := s.proofs.PresignRead(ctx, row.ObjectKey, ttl)
		if err != nil {
			return nil, proofReadError(err)
		}
		out = append(out, ProofView{ID: row.ID, URL: url, ContentType: row.ContentType})
	}
	return out, nil
}

// proofReadError names the STEP that failed. An admin told "something went
// wrong" while settling a dispute cannot tell whether the proof is missing or
// the store is down, and those call for different actions.
func proofReadError(err error) error {
	if err == objectstore.ErrDisabled {
		return apperr.New(503, apperr.CodeObjectStoreUnavailable,
			"Stored documents cannot be read right now. Please try again shortly.")
	}
	return fmt.Errorf("presign proof read: %w", err)
}

// strv unwraps a nullable text column for display. An absent reason renders as
// nothing rather than as a placeholder.
func strv(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
