package points

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
	"github.com/manjo/ticketing/backend/pkg/weblink"
)

// The Instagram Story mission (spec 029 US3, research R12, R14, R15).
//
// ─────────────────────────────────────────────────────────────────────────────
// NOTHING HERE VERIFIES ANYTHING ABOUT THE STORY.
//
// The visitor says they posted it and the points are granted (FR-050). What
// bounds the source is therefore not a check on the evidence but three
// structural limits, and each is enforced by the DATABASE rather than by a read
// followed by a write: a daily allowance claimed by a conditional upsert, one
// claim per story enforced by a unique index, and proofs that must belong to
// this visitor at this event. Staff remove abusive claims afterwards (FR-068),
// which is the fourth.
// ─────────────────────────────────────────────────────────────────────────────

// StoryProofRole is which of the three proofs an upload is.
type StoryProofRole string

const (
	RoleFollowEvent    StoryProofRole = "follow_event"
	RoleFollowPlatform StoryProofRole = "follow_platform"
	RoleStory          StoryProofRole = "story"
)

// storyProofTypes maps a role onto the upload type that stores it. Three types
// rather than a role column, so an upload still says what it is by its
// (type_id, ref_id) alone (research R14).
var storyProofTypes = map[StoryProofRole]objectstore.Type{
	RoleFollowEvent:    objectstore.TypeStoryFollowEvent,
	RoleFollowPlatform: objectstore.TypeStoryFollowPlatform,
	RoleStory:          objectstore.TypeStoryProof,
}

// storyProofRoles is the set every submission must carry, in a fixed order so
// credentials come back the same way twice.
var storyProofRoles = []StoryProofRole{RoleFollowEvent, RoleFollowPlatform, RoleStory}

// StoryCredential is one minted, single-object upload credential.
type StoryCredential struct {
	Role      StoryProofRole
	UploadID  uuid.UUID
	URL       string
	Fields    map[string]string
	ExpiresAt time.Time
}

// StoryProof is one proof a submission claims: which role, and the upload id
// the browser was given for it.
type StoryProof struct {
	Role      StoryProofRole
	UploadID  uuid.UUID
	SizeBytes *int64
}

// SubmitStoryRequest is a visitor's claim.
type SubmitStoryRequest struct {
	// Link is REQUIRED (FR-045, tightened 2026-09-22): every claim names the
	// story it is made of. It was optional until then, and what that cost is
	// the duplicate rule — the unique index in section G can only stop a story
	// being claimed twice if the claim says which story it is, so a visitor who
	// left the box empty could spend their whole daily allowance on one post.
	Link   string
	Proofs []StoryProof
}

// StorySubmissionResult is what the mission screen shows afterwards.
type StorySubmissionResult struct {
	SubmissionID  uuid.UUID
	PointsAwarded decimal.Decimal
	Points        decimal.Decimal
}

// --- The link (research R15) ------------------------------------------------

// normaliseStoryLink turns a typed address into the key the unique index
// compares, or refuses it.
//
// ─────────────────────────────────────────────────────────────────────────────
// ANY VALID URL, NOT ONLY AN INSTAGRAM STORY (clarified 2026-09-16).
//
// This refused anything that was not `https://instagram.com/stories/…`, and
// that rule is withdrawn: a visitor pastes what their phone's share sheet gives
// them, which is a shortlink as often as a story address, and a claim turned
// away for the SHAPE of a link is a claim turned away for nothing — the link is
// optional and nothing is verified from it anyway (FR-050). What remains is
// that it has to be a link: scheme, host, and the two schemes a browser can
// open. The duplicate rule is untouched and is the whole reason the key exists.
//
// The normalised form is unchanged for Instagram addresses — `host + path`
// produces exactly what `"instagram.com" + path` did — so every key already
// stored keeps matching.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE KEY IGNORES WHAT VARIES PER SHARE AND KEEPS WHAT IDENTIFIES THE STORY.
//
// Instagram's share links carry `?igsh=…`, which differs every time the same
// story is shared — so comparing raw links would let one story be claimed
// repeatedly. Query, fragment, host case and a leading `www.` are therefore
// dropped, and a trailing slash with them.
//
// THE PATH'S CASE IS KEPT. Usernames in a story path are case-insensitive but
// story IDS are not, and folding the whole path could merge two different
// stories into one key — refusing the second visitor's genuine claim.
// ─────────────────────────────────────────────────────────────────────────────
func normaliseStoryLink(raw string) (string, error) {
	// THROUGH pkg/weblink, which is the one place that decides what an address
	// is (consolidated 2026-09-16). This carried its own copy of that rule, as
	// did the event's social link and the gateway's base URL; the sentence a
	// visitor reads stays here, because only this caller knows who is reading.
	parsed, err := weblink.Parse(raw)
	if err != nil {
		return "", errStoryLinkInvalid()
	}
	host := strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www.")

	// A trailing slash names the same address.
	path := strings.TrimSuffix(parsed.EscapedPath(), "/")

	return host + path, nil
}

func errStoryLinkInvalid() error {
	return apperr.BadRequest(apperr.CodeValidation, invalidStoryLink).
		WithData(map[string]string{"story_link": invalidStoryLink})
}

func errStoryLinkMissing() error {
	return apperr.BadRequest(apperr.CodeValidation, missingStoryLink).
		WithData(map[string]string{"story_link": missingStoryLink})
}

// invalidStoryLink is the one sentence a link this cannot read produces.
const invalidStoryLink = "Please enter a valid link."

// missingStoryLink is what a claim naming no story at all is told. A SEPARATE
// sentence from the one above, because the two are different mistakes: an empty
// box has nothing to correct, and "Please enter a valid link." aimed at it reads
// as a complaint about something the visitor never typed.
const missingStoryLink = "Please enter your story link."

// storyLink reads the address a claim names, or refuses the claim.
//
// Both returns are pointers because the COLUMNS stay nullable: submissions
// stored while the link was optional still hold NULL, and history is not
// rewritten by a rule that arrived after it. What changed is what a new claim
// may be, not what an old one was.
func storyLink(raw string) (link, key *string, err error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil, errStoryLinkMissing()
	}
	normalised, err := normaliseStoryLink(trimmed)
	if err != nil {
		return nil, nil, err
	}
	return &trimmed, &normalised, nil
}

// --- Minting the three proofs (research R14) --------------------------------

// MintStoryUploads issues one single-object credential per proof, and records
// the intent rows the submission will later claim.
//
// The checks here are ADVISORY and deliberately so: they exist to tell a
// visitor who cannot submit before they upload three photographs over a venue's
// signal (FR-055). SubmitStory re-checks every one of them inside its
// transaction, which is where the rules are actually enforced.
func (s *Service) MintStoryUploads(ctx context.Context, eventID uuid.UUID, email string, roles []StoryProofRole, contentType string) ([]StoryCredential, error) {
	email = CanonicalEmail(email)
	if err := requireStoryRoles(roles); err != nil {
		return nil, err
	}
	if _, ok := objectstore.AllowedContentTypes[contentType]; !ok {
		return nil, apperr.BadRequest(apperr.CodeValidation,
			"That file type cannot be uploaded.")
	}
	if s.proofs == nil {
		return nil, errObjectStoreUnavailable()
	}

	settings, err := s.storyPreconditions(ctx, eventID, email)
	if err != nil {
		return nil, err
	}
	// A NON-CLAIMING read: it must not spend the allowance, because the visitor
	// has not submitted anything yet. The claim happens once, at submission.
	day, err := PeriodStart(PeriodDay, time.Now())
	if err != nil {
		return nil, err
	}
	used, err := s.repo.VisitorAllowanceUsed(ctx, eventID, email, day)
	if err != nil {
		return nil, err
	}
	if used >= settings.SocialUploadLimit {
		return nil, errStoryLimitReached()
	}

	credentials := make([]StoryCredential, 0, len(roles))
	for _, role := range roles {
		uploadType := storyProofTypes[role]
		credential, err := s.proofs.MintUpload(ctx, objectstore.UploadSpec{
			Type: uploadType, EventID: eventID, ContentType: contentType,
		})
		if errors.Is(err, objectstore.ErrDisabled) {
			return nil, errObjectStoreUnavailable()
		}
		if err != nil {
			return nil, err
		}
		uploadID, err := s.repo.CreateVisitorUpload(ctx, credential.Key, uploadType, email, contentType)
		if err != nil {
			return nil, err
		}
		credentials = append(credentials, StoryCredential{
			Role: role, UploadID: uploadID, URL: credential.URL, Fields: credential.Fields,
			ExpiresAt: credential.ExpiresAt,
		})
	}

	s.log.InfoContext(ctx, "story upload credentials minted",
		"route", "visitor.story.credentials", "outcome", "minted", "event_id", eventID.String())
	return credentials, nil
}

// requireStoryRoles refuses anything but the three roles, each exactly once: a
// submission is the whole mission, not a subset of it (FR-051).
func requireStoryRoles(roles []StoryProofRole) error {
	seen := map[StoryProofRole]bool{}
	for _, role := range roles {
		if _, ok := storyProofTypes[role]; !ok || seen[role] {
			return errStoryProofMissing()
		}
		seen[role] = true
	}
	if len(seen) != len(storyProofRoles) {
		return errStoryProofMissing()
	}
	return nil
}

// --- Submitting (research R12) ----------------------------------------------

// SubmitStory records a claim and credits it, in ONE transaction.
//
// The order of the refusals is the requirement (FR-047, R12): a visitor is told
// the first thing that is actually true of them, and every refusal rolls back
// everything before it — so a duplicate link discovered after the allowance was
// claimed leaves the allowance unspent (FR-059).
func (s *Service) SubmitStory(ctx context.Context, eventID uuid.UUID, email string, req SubmitStoryRequest) (StorySubmissionResult, error) {
	email = CanonicalEmail(email)

	// BEFORE anything is read or spent. A claim that names no story, or names
	// something that is not an address, is malformed rather than unlucky — there
	// is no state to consult and nothing to roll back.
	link, linkKey, err := storyLink(req.Link)
	if err != nil {
		return StorySubmissionResult{}, err
	}

	// Outside the transaction: it asks the ticket domain, which is a different
	// service and must not be called with a transaction open.
	live, err := s.tickets.HoldsLiveTicketAt(ctx, eventID, email)
	if err != nil {
		return StorySubmissionResult{}, err
	}
	if !live {
		return StorySubmissionResult{}, s.refuseStory(ctx, eventID, errVisitorNotRegistered())
	}
	admitted, err := s.tickets.AdmittedAt(ctx, eventID, email)
	if err != nil {
		return StorySubmissionResult{}, err
	}

	day, err := PeriodStart(PeriodDay, time.Now())
	if err != nil {
		return StorySubmissionResult{}, err
	}

	var result StorySubmissionResult
	err = db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		// The window first, and from the database: `now()` inside this
		// transaction is the instant the ledger entry receives.
		window, err := repo.LeaderboardWindowState(txCtx, eventID)
		if err != nil {
			return err
		}
		if err := requireLeaderboardOpen(window); err != nil {
			return err
		}
		if !admitted {
			return apperr.Conflict(apperr.CodeTicketNotAdmitted,
				"This mission opens once your ticket has been scanned at the entrance.")
		}

		settings, err := repo.Settings(txCtx, eventID)
		if err != nil {
			return err
		}
		if settings.SocialUploadLimit <= 0 {
			return apperr.Conflict(apperr.CodeStorySubmissionsOff,
				"This event is not accepting story submissions.")
		}

		if _, err := repo.ClaimStoryAllowance(txCtx, eventID, email, day, settings.SocialUploadLimit); err != nil {
			if errors.Is(err, ErrStoryAllowanceSpent) {
				return errStoryLimitReached()
			}
			return err
		}

		award := settings.SocialPointsPerUpload
		submission, err := repo.InsertStorySubmission(txCtx, eventID, email, link, linkKey, award, day)
		if err != nil {
			if errors.Is(err, ErrStoryLinkTaken) {
				return apperr.Conflict(apperr.CodeStoryAlreadySubmitted,
					"This Instagram Story has already been submitted.")
			}
			return err
		}

		claimed := 0
		for _, proof := range req.Proofs {
			uploadType, ok := storyProofTypes[proof.Role]
			if !ok {
				return errStoryProofMissing()
			}
			ok, err := repo.ClaimStoryUpload(txCtx, submission.ID, proof.UploadID, eventID, uploadType, email, proof.SizeBytes)
			if err != nil {
				return err
			}
			if ok {
				claimed++
			}
		}
		// Exactly three, each a different role. Fewer means an id was another
		// visitor's, another event's, or already spent — none of which may
		// credit a claim, so the whole submission rolls back.
		if claimed != len(storyProofRoles) {
			return errStoryProofMissing()
		}

		entry, err := repo.Credit(txCtx, Entry{
			EventID:           eventID,
			Email:             email,
			Source:            SourceVisitorSubmission,
			Delta:             award,
			StorySubmissionID: &submission.ID,
			// NO AUTHOR. A visitor's own claim is not a member of staff's
			// action, and the database refuses an entry that says otherwise
			// (Principle XI, migration 000053).
			CreatedBy: nil,
		}, "")
		if err != nil {
			return err
		}

		result = StorySubmissionResult{
			SubmissionID:  submission.ID,
			PointsAwarded: award,
			Points:        entry.BalanceAfter,
		}

		// After COMMIT, and registered separately for the sale's reason: a
		// cache failure must not stop the stream, and the ledger is
		// authoritative either way.
		db.AfterCommit(txCtx, func(afterCtx context.Context) {
			if err := s.project(afterCtx, eventID, LeaderboardWindow{From: window.From, To: window.To}, email, award, entry.CreatedAt); err != nil {
				s.log.WarnContext(afterCtx, "cached total not updated; the ledger is unaffected",
					"event_id", eventID.String(), "error", err.Error())
				s.projectionFailed()
				return
			}
			s.observeProjection(entry.CreatedAt)
		})
		db.AfterCommit(txCtx, func(context.Context) { s.announce(eventID, email) })
		return nil
	})
	if err != nil {
		return StorySubmissionResult{}, s.refuseStory(ctx, eventID, err)
	}

	s.log.InfoContext(ctx, "story submission credited",
		"route", "visitor.story.submit", "outcome", "credited", "event_id", eventID.String())
	s.observeStorySubmission("credited")
	return result, nil
}

// refuseStory records WHY a submission was refused — the code, never who.
func (s *Service) refuseStory(ctx context.Context, eventID uuid.UUID, err error) error {
	outcome := "error"
	var appErr *apperr.Error
	if errors.As(err, &appErr) {
		outcome = appErr.Code
	}
	s.log.InfoContext(ctx, "story submission refused",
		"route", "visitor.story.submit", "outcome", outcome, "event_id", eventID.String())
	s.observeStorySubmission(outcome)
	return err
}

// storyPreconditions is what both minting and the mission page ask: may this
// visitor claim at all? It returns the settings so a caller need not re-read
// them.
func (s *Service) storyPreconditions(ctx context.Context, eventID uuid.UUID, email string) (Settings, error) {
	live, err := s.tickets.HoldsLiveTicketAt(ctx, eventID, email)
	if err != nil {
		return Settings{}, err
	}
	if !live {
		return Settings{}, errVisitorNotRegistered()
	}

	window, err := s.repo.LeaderboardWindowState(ctx, eventID)
	if err != nil {
		return Settings{}, err
	}
	if err := requireLeaderboardOpen(window); err != nil {
		return Settings{}, err
	}

	admitted, err := s.tickets.AdmittedAt(ctx, eventID, email)
	if err != nil {
		return Settings{}, err
	}
	if !admitted {
		return Settings{}, apperr.Conflict(apperr.CodeTicketNotAdmitted,
			"This mission opens once your ticket has been scanned at the entrance.")
	}

	settings, err := s.repo.Settings(ctx, eventID)
	if err != nil {
		return Settings{}, err
	}
	if settings.SocialUploadLimit <= 0 {
		return Settings{}, apperr.Conflict(apperr.CodeStorySubmissionsOff,
			"This event is not accepting story submissions.")
	}
	return settings, nil
}

func errStoryLimitReached() error {
	return apperr.Conflict(apperr.CodeStoryDailyLimitReached,
		"Daily submission limit reached. You can submit again tomorrow.")
}

func errStoryProofMissing() error {
	return apperr.BadRequest(apperr.CodeStoryProofMissing, "Please upload the required proof.")
}

func errObjectStoreUnavailable() error {
	return apperr.New(503, apperr.CodeObjectStoreUnavailable,
		"Uploads are unavailable right now. Please try again in a few minutes.")
}

// observeStorySubmission counts one outcome — `credited`, or the refusal's
// code. Never an identifier (research R23).
func (s *Service) observeStorySubmission(outcome string) {
	if s.telemetry == nil {
		return
	}
	s.telemetry.ObserveStorySubmission(outcome)
}

// --- Story Management (spec 029 US4, research R16) --------------------------

// StorySubmissionView is one row as staff read it. It MAY name the visitor:
// this is a staff surface, and settling "who claimed this" is its whole job
// (FR-070). The public board still never sees any of it.
type StorySubmissionView struct {
	ID            uuid.UUID
	EventID       uuid.UUID
	EventName     string
	SubmittedAt   time.Time
	VisitorName   string
	Username      string
	Email         string
	StoryLink     *string
	PointsAwarded decimal.Decimal
	Proofs        []StoryProofRole
}

// StoryProofLink is a short-lived link to one stored proof.
type StoryProofLink struct {
	Role      StoryProofRole
	URL       string
	ExpiresAt time.Time
}

// storyProofReadTTL is how long a staff proof link lives. Long enough to open
// and read, short enough that a copied address is useless by the time it is
// pasted anywhere (FR-066).
const storyProofReadTTL = 5 * time.Minute

// roleOfType is the inverse of storyProofTypes, for reading a stored proof back.
var roleOfType = map[objectstore.Type]StoryProofRole{
	objectstore.TypeStoryFollowEvent:    RoleFollowEvent,
	objectstore.TypeStoryFollowPlatform: RoleFollowPlatform,
	objectstore.TypeStoryProof:          RoleStory,
}

// ListStorySubmissions reads one page of active submissions (FR-064, FR-065).
func (s *Service) ListStorySubmissions(ctx context.Context, filter StorySubmissionFilter) ([]StorySubmissionView, int64, error) {
	rows, total, err := s.repo.ListStorySubmissions(ctx, filter)
	if err != nil {
		return nil, 0, err
	}

	out := make([]StorySubmissionView, 0, len(rows))
	for _, row := range rows {
		out = append(out, StorySubmissionView{
			ID: row.ID, EventID: row.EventID, EventName: row.EventName,
			SubmittedAt: row.SubmittedAt, VisitorName: row.VisitorName, Username: row.Username,
			Email: row.Email, StoryLink: row.StoryLink, PointsAwarded: row.PointsAwarded,
			// The three roles a submission always has. Read from the rows rather
			// than assumed only when a proof is actually opened — the list says
			// WHICH proofs exist, and all three always do (FR-051).
			Proofs: storyProofRoles,
		})
	}
	return out, total, nil
}

// StoryProofs mints short-lived read credentials for one submission's proofs
// (FR-066). `eventID` is the Admin's own event, or nil for a Super Admin.
//
// The submission is resolved BY EVENT in the statement, so a credential cannot
// be minted for another event's proof — the scope is a WHERE clause rather than
// a check the handler remembers.
func (s *Service) StoryProofs(ctx context.Context, eventID *uuid.UUID, id uuid.UUID) ([]StoryProofLink, error) {
	stored, err := s.repo.StoryProofKeys(ctx, eventID, id)
	if err != nil {
		return nil, err
	}
	if len(stored) == 0 {
		return nil, apperr.NotFound(apperr.CodeNotFound, "That submission was not found.")
	}
	if s.proofs == nil {
		return nil, errObjectStoreUnavailable()
	}

	expiresAt := time.Now().Add(storyProofReadTTL)
	out := make([]StoryProofLink, 0, len(stored))
	for _, proof := range stored {
		url, err := s.proofs.PresignRead(ctx, proof.ObjectKey, storyProofReadTTL)
		if err != nil {
			if errors.Is(err, objectstore.ErrDisabled) {
				return nil, errObjectStoreUnavailable()
			}
			return nil, fmt.Errorf("presign story proof: %w", err)
		}
		out = append(out, StoryProofLink{Role: roleOfType[proof.Type], URL: url, ExpiresAt: expiresAt})
	}
	return out, nil
}

// ReversalResult is what a deletion reports back.
type ReversalResult struct {
	SubmissionID    uuid.UUID
	ReversalEntryID uuid.UUID
	Delta           decimal.Decimal
}

// ReverseStorySubmission deletes a submission and takes its points back
// (FR-067–FR-069, research R16).
//
// ─────────────────────────────────────────────────────────────────────────────
// A COMPENSATING ENTRY, NOT AN ERASURE.
//
// The credit stays in the ledger and a second entry reverses it, because
// Principle XI makes the ledger append-only — so "these points were granted and
// then removed by Sinta at 20:14" remains answerable afterwards, which is
// exactly the question a dispute asks. The submission row stays too; only the
// LIST stops showing it.
//
// It reverses the FULL award even when that takes the visitor below zero
// (FR-069): the claim was not valid, and leaving part of it credited would be
// a partial refusal nobody asked for.
// ─────────────────────────────────────────────────────────────────────────────
func (s *Service) ReverseStorySubmission(ctx context.Context, eventID *uuid.UUID, actor uuid.UUID, id uuid.UUID) (ReversalResult, error) {
	var result ReversalResult
	err := db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)

		submission, err := repo.StorySubmissionForReversal(txCtx, eventID, id)
		if errors.Is(err, ErrNotFound) {
			return apperr.NotFound(apperr.CodeNotFound, "That submission was not found.")
		}
		if err != nil {
			return err
		}

		// The duration the reversal is ranked under (FR-132). After the lookup
		// because the SUBMISSION names the event — a caller without one reaches
		// it through here — and before the credit, so it lengthens no balance
		// lock. Not a refusal: a removal is permitted after close.
		window, err := repo.LeaderboardWindowState(txCtx, submission.EventID)
		if err != nil {
			return err
		}

		delta := submission.PointsAwarded.Neg()
		written, err := repo.Credit(txCtx, Entry{
			EventID:   submission.EventID,
			Email:     submission.Email,
			Source:    SourceAdminAdjustment,
			Delta:     delta,
			CreatedBy: &actor,
			// The credit this undoes. The partial unique index on it is what
			// makes a doubled reversal impossible — decided by the database
			// rather than by a read followed by a write.
			Reverses: &submission.CreditEntryID,
			Reason:   "Story submission removed by staff.",
		}, "")
		if err != nil {
			if isUniqueViolation(err) {
				// A DIFFERENT sentence from "not found", deliberately: somebody
				// who pressed twice needs to know the first press worked.
				return apperr.Conflict(apperr.CodeSubmissionAlreadyReversed,
					"That submission has already been removed. Its points were deducted then.")
			}
			return err
		}

		active, err := repo.MarkStorySubmissionDeleted(txCtx, submission.ID, actor)
		if err != nil {
			return err
		}
		if !active {
			// The row was deleted between the lock and here, which the lock is
			// supposed to prevent — refusing keeps the ledger honest either way.
			return apperr.Conflict(apperr.CodeSubmissionAlreadyReversed,
				"That submission has already been removed. Its points were deducted then.")
		}

		// The allowance is NOT given back (FR-060). The day's claim was spent
		// when it was made, and returning it would let a visitor whose claim was
		// removed simply submit another.

		result = ReversalResult{
			SubmissionID: submission.ID, ReversalEntryID: written.ID, Delta: delta,
		}

		db.AfterCommit(txCtx, func(afterCtx context.Context) {
			if err := s.project(afterCtx, submission.EventID, LeaderboardWindow{From: window.From, To: window.To}, submission.Email, delta, written.CreatedAt); err != nil {
				s.log.WarnContext(afterCtx, "cached total not updated after a story removal; the ledger is unaffected",
					"event_id", submission.EventID.String(), "error", err.Error())
				s.projectionFailed()
				return
			}
			s.observeProjection(written.CreatedAt)
		})
		db.AfterCommit(txCtx, func(context.Context) { s.announce(submission.EventID, submission.Email) })
		return nil
	})
	if err != nil {
		outcome := "error"
		var appErr *apperr.Error
		if errors.As(err, &appErr) {
			outcome = appErr.Code
		}
		// The submission id is an opaque identifier of a RECORD, not of a
		// person, so it may be logged. The email and the username may not
		// (FR-074).
		s.log.InfoContext(ctx, "story submission removal refused",
			"route", "admin.story.reverse", "outcome", outcome, "submission_id", id.String())
		return ReversalResult{}, err
	}

	s.log.InfoContext(ctx, "story submission removed",
		"route", "admin.story.reverse", "outcome", "reversed",
		"submission_id", result.SubmissionID.String())
	s.observeStorySubmission("reversed")
	return result, nil
}
