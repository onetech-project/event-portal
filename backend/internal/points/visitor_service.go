package points

import (
	"context"
	"errors"
	"net/mail"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/shopspring/decimal"

	"github.com/manjo/ticketing/backend/pkg/apperr"
	"github.com/manjo/ticketing/backend/pkg/db"
)

// The visitor surface's reads (spec 029 US2): identification, and the standing
// a recognised visitor sees.
//
// ─────────────────────────────────────────────────────────────────────────────
// IDENTIFICATION IS AN ASSERTION, NOT A SIGN-IN (Constitution Principle XII).
//
// Anyone may type any email. What this checks is that the address holds a live
// ticket at this event — never that the person typing it owns the address. The
// token it mints says exactly that much and no more, which is why nothing a
// visitor can do with it moves points except the one capped, reversible
// source this feature adds, and why no name in this file says "session".
// ─────────────────────────────────────────────────────────────────────────────

// Gap kinds: which distance the standing card talks about (data-model §3.3).
const (
	GapDefend = "defend" // the visitor is first; there is no gap to close
	GapFirst  = "first"  // on the board, or off one with room left: the distance to first place
	GapTop20  = "top20"  // below a full board: the distance to twentieth
)

// Mission states, first match wins (data-model §3.5, research R25).
const (
	MissionOff          = "off"
	MissionNotStarted   = "not_started"
	MissionEnded        = "ended"
	MissionNotAdmitted  = "not_admitted"
	MissionLimitReached = "limit_reached"
	MissionOpen         = "open"
)

// Identification is what an accepted email earns: a token, and the name the
// visitor will see on their chip.
type Identification struct {
	Token             string
	ExpiresAt         time.Time
	EntryID           string
	Username          string
	UsernameIsDefault bool
}

// StandingGap is how far the visitor is from the next thing worth reaching.
// Points is empty for GapDefend.
type StandingGap struct {
	Kind   string
	Points decimal.Decimal
}

// MissionStatus is what the standing says about the story mission.
type MissionStatus struct {
	State           string
	PointsPerUpload decimal.Decimal
	UsedToday       int32
	DailyLimit      int32
	Accounts        MissionAccounts
}

// MissionAccounts names the two accounts the mission asks a visitor to follow
// and tag (spec 029 FR-080).
//
// ─────────────────────────────────────────────────────────────────────────────
// THEY COME FROM TWO DIFFERENT PLACES, AND THAT IS THE REQUIREMENT.
//
// The EVENT's account is one of the ones its organiser already lists, marked
// with `leaderboard` — so an event that has not chosen leaves it empty
// and the page says "our Instagram" rather than naming somebody else's account.
// The PLATFORM's is Manjo's own: the same at every event, not an organiser's to
// set, and therefore configuration rather than a row.
//
// They travel on the mission's own payload so the page and the submission it
// would make cannot disagree about who is being followed.
// ─────────────────────────────────────────────────────────────────────────────
type MissionAccounts struct {
	// FollowEvent is the event's handle WITHOUT its '@', or empty.
	FollowEvent string
	// FollowPlatform is Manjo's handle, from PLATFORM_INSTAGRAM_USERNAME.
	FollowPlatform string
	// PlatformName is the platform's display name for "Must tag … and Manjo".
	// The event's half of that sentence is the EVENT'S OWN NAME, which every
	// surface that prints it has already read.
	PlatformName string
}

// VisitorStanding is a recognised visitor's own view of the board.
//
// Rank is nil OUTSIDE the Top 20, and nothing in this package computes it
// there: a rank that exists in memory can reach a log or a serializer, and
// FR-026 forbids it on every surface and in every response.
type VisitorStanding struct {
	EntryID           string
	Username          string
	UsernameIsDefault bool
	Points            decimal.Decimal
	Rank              *int
	Gap               StandingGap
	EndsAt            time.Time
	Mission           MissionStatus
}

// errVisitorNotRegistered is the one refusal identification gives for every
// address it will not accept — unknown anywhere, known elsewhere, or holding
// only a withdrawn ticket here. One answer, so the endpoint cannot be used to
// learn which addresses exist (FR-017).
func errVisitorNotRegistered() error {
	return apperr.NotFound(apperr.CodeVisitorNotRegistered,
		"Email address not registered. Please contact the organizing committee if you're already registered.")
}

func errEventNotFound() error {
	return apperr.NotFound(apperr.CodeEventNotFound, "Event not found.")
}

// Identify accepts an email for an event when it holds a live ticket there, and
// mints the visitor token that says so (FR-014–FR-021).
func (s *Service) Identify(ctx context.Context, eventID uuid.UUID, rawEmail string) (Identification, error) {
	email, err := visitorEmail(rawEmail)
	if err != nil {
		return Identification{}, err
	}
	if !s.visitorTokens.Enabled() {
		return Identification{}, visitorSurfaceUnavailable()
	}
	if _, err := s.publishedEvent(ctx, eventID); err != nil {
		return Identification{}, err
	}

	live, err := s.tickets.HoldsLiveTicketAt(ctx, eventID, email)
	if err != nil {
		return Identification{}, err
	}
	if !live {
		s.log.InfoContext(ctx, "visitor identification refused",
			"route", "visitor.identify", "outcome", apperr.CodeVisitorNotRegistered,
			"event_id", eventID.String())
		return Identification{}, errVisitorNotRegistered()
	}

	token, expiresAt, err := s.visitorTokens.Mint(eventID, email, time.Now())
	if errors.Is(err, ErrVisitorSurfaceUnavailable) {
		return Identification{}, visitorSurfaceUnavailable()
	}
	if err != nil {
		return Identification{}, err
	}

	handle, err := s.handleOf(ctx, eventID, email)
	if err != nil {
		return Identification{}, err
	}

	// No email, no username: the record says an identification happened at
	// this event, and nothing about who (research R23).
	s.log.InfoContext(ctx, "visitor identified",
		"route", "visitor.identify", "outcome", "accepted", "event_id", eventID.String())

	return Identification{
		Token:             token,
		ExpiresAt:         expiresAt,
		EntryID:           s.visitorTokens.EntryID(eventID, email),
		Username:          handle.Username,
		UsernameIsDefault: !handle.Chosen,
	}, nil
}

// Standing is a recognised visitor's own view: their in-window total, their
// place when it is inside the Top 20 and only then, the gap worth talking about,
// the countdown's target and the mission's state (FR-022–FR-030, research R8).
func (s *Service) Standing(ctx context.Context, eventID uuid.UUID, email string) (VisitorStanding, error) {
	email = CanonicalEmail(email)
	event, err := s.publishedEvent(ctx, eventID)
	if err != nil {
		return VisitorStanding{}, err
	}

	top, settings, err := s.topOfBoard(ctx, eventID)
	if err != nil {
		return VisitorStanding{}, err
	}
	mine, err := s.repo.VisitorWindowTotal(ctx, eventID, email, settings.LeaderboardFrom, settings.LeaderboardTo)
	if err != nil {
		return VisitorStanding{}, err
	}
	handle, err := s.handleOf(ctx, eventID, email)
	if err != nil {
		return VisitorStanding{}, err
	}
	mission, err := s.missionStatus(ctx, eventID, email, settings, time.Now())
	if err != nil {
		return VisitorStanding{}, err
	}

	rank, gap := standingOf(top, email, mine)
	return VisitorStanding{
		EntryID:           s.visitorTokens.EntryID(eventID, email),
		Username:          handle.Username,
		UsernameIsDefault: !handle.Chosen,
		Points:            mine,
		Rank:              rank,
		Gap:               gap,
		EndsAt:            endsAt(settings, event),
		Mission:           mission,
	}, nil
}

// standingOf places a visitor against the Top 20 (data-model §3.3).
//
// The rank comes from the visitor's POSITION in `top` and from nowhere else, so
// a visitor absent from it cannot be given one. Gaps round UP and never fall
// below 1 point outside first place: "need 0 more" to reach a place you do not
// hold would be a lie, and so would understating a fractional distance.
func standingOf(top []boardEntry, email string, mine decimal.Decimal) (*int, StandingGap) {
	for i, entry := range top {
		if entry.Email != email {
			continue
		}
		rank := i + 1
		if rank == 1 {
			return &rank, StandingGap{Kind: GapDefend}
		}
		return &rank, StandingGap{Kind: GapFirst, Points: gapTo(top[0].Points, mine)}
	}

	if len(top) < PublicBoardSize {
		// Fewer than twenty on the board: any point at all is a place in it, so
		// the race is for first (FR-027, changed 2026-09-17). An empty board has no
		// first to measure, and the floor makes the distance one point.
		first := decimal.Zero
		if len(top) > 0 {
			first = top[0].Points
		}
		return nil, StandingGap{Kind: GapFirst, Points: gapTo(first, mine)}
	}
	return nil, StandingGap{Kind: GapTop20, Points: gapTo(top[PublicBoardSize-1].Points, mine)}
}

// gapTo is `target - mine`, rounded up, and never less than 1.
func gapTo(target, mine decimal.Decimal) decimal.Decimal {
	gap := target.Sub(mine).Ceil()
	if gap.LessThan(decimal.NewFromInt(1)) {
		return decimal.NewFromInt(1)
	}
	return gap
}

// missionStatus reads what missionState needs and answers it.
func (s *Service) missionStatus(ctx context.Context, eventID uuid.UUID, email string, settings Settings, now time.Time) (MissionStatus, error) {
	status := MissionStatus{
		PointsPerUpload: settings.SocialPointsPerUpload,
		DailyLimit:      settings.SocialUploadLimit,
	}

	day, err := PeriodStart(PeriodDay, now)
	if err != nil {
		return MissionStatus{}, err
	}
	status.UsedToday, err = s.repo.VisitorAllowanceUsed(ctx, eventID, email, day)
	if err != nil {
		return MissionStatus{}, err
	}

	admitted, err := s.tickets.AdmittedAt(ctx, eventID, email)
	if err != nil {
		return MissionStatus{}, err
	}

	account, err := s.repo.LeaderboardSocialAccount(ctx, eventID)
	if err != nil {
		return MissionStatus{}, err
	}
	status.Accounts = MissionAccounts{
		FollowEvent:    account,
		FollowPlatform: s.platform.Instagram,
		PlatformName:   s.platform.Name,
	}

	status.State = missionState(settings, now, admitted, status.UsedToday)
	return status, nil
}

// missionState is the mission's state, first match wins (data-model §3.5).
//
// The ORDER is the requirement: a mission switched off is "off" even after the
// window closes, and a closed window is "ended" even for a visitor who was never
// admitted — each answer is the one thing the visitor could act on, or the
// honest reason they cannot.
func missionState(settings Settings, now time.Time, admitted bool, usedToday int32) string {
	switch {
	case settings.SocialUploadLimit <= 0:
		return MissionOff
	case settings.LeaderboardFrom != nil && now.Before(*settings.LeaderboardFrom):
		return MissionNotStarted
	case windowClosed(settings, now):
		return MissionEnded
	case !admitted:
		return MissionNotAdmitted
	case usedToday >= settings.SocialUploadLimit:
		return MissionLimitReached
	default:
		return MissionOpen
	}
}

// publishedEvent resolves the event the path names, as the visitor surface's
// own 404.
func (s *Service) publishedEvent(ctx context.Context, eventID uuid.UUID) (EventRef, error) {
	if s.events == nil {
		return EventRef{}, errors.New("points: no event provider attached")
	}
	event, err := s.events.PublishedEvent(ctx, eventID)
	if errors.Is(err, ErrNotFound) {
		return EventRef{}, errEventNotFound()
	}
	return event, err
}

// handleOf is one visitor's display name and whether they chose it.
func (s *Service) handleOf(ctx context.Context, eventID uuid.UUID, email string) (Handle, error) {
	handles, err := s.repo.HandlesForEmails(ctx, eventID, []string{email})
	if err != nil {
		return Handle{}, err
	}
	return handles[CanonicalEmail(email)], nil
}

// visitorEmail canonicalises a typed address and refuses one that is empty or
// not an address, with the field message the dialog shows (FR-016).
func visitorEmail(raw string) (string, error) {
	email := CanonicalEmail(raw)
	if email == "" {
		return "", apperr.BadRequest(apperr.CodeValidation, "Email address is required").
			WithData(map[string]string{"email": "Email address is required"})
	}
	// ParseAddress accepts "Name <a@b>"; requiring the parsed address to BE the
	// input refuses that, so a display name cannot ride along into a lookup.
	parsed, err := mail.ParseAddress(email)
	if err != nil || parsed.Address != email {
		return "", apperr.BadRequest(apperr.CodeValidation, "Enter a valid email address").
			WithData(map[string]string{"email": "Enter a valid email address"})
	}
	return email, nil
}

// --- Choosing a username (spec 029 FR-034–FR-036) ---------------------------

// usernameShape is FR-035's rule, stated once: 3–24 characters of letters,
// digits, spaces, dot, underscore and hyphen.
var usernameShape = regexp.MustCompile(`^[A-Za-z0-9 ._-]{3,24}$`)

// defaultShape is the tail of a DEFAULT name under any prefix — an underscore
// and exactly eight digits.
var defaultShape = regexp.MustCompile(`_[0-9]{8}$`)

// ChosenUsername is what a save returns: the name, and the fact that it is no
// longer a default one.
type ChosenUsername struct {
	Username          string
	UsernameIsDefault bool
}

// SetUsername records the name a visitor chose (FR-034–FR-036).
//
// ─────────────────────────────────────────────────────────────────────────────
// A NAME MAY NOT END LIKE A DEFAULT ONE, AND THAT IS NOT FUSSINESS.
//
// Default names are `{prefix}_{8 digits}` and a prefix change re-issues every
// one of them (FR-037). A visitor who chose `JAVER_00000042` would keep it
// through such a change — and would then be the one visitor whose name did not
// follow the prefix, looking for all the world like a bug in the re-issue. The
// shape is refused here AND by the table's CHECK, because the database is where
// the guarantee has to live.
// ─────────────────────────────────────────────────────────────────────────────
//
// Uniqueness is the unique index's decision, not a read's: two visitors saving
// "Dotmod" and "DOTMOD" at the same instant leave exactly one holder (FR-036).
func (s *Service) SetUsername(ctx context.Context, eventID uuid.UUID, email, raw string) (ChosenUsername, error) {
	email = CanonicalEmail(email)
	username, err := visitorUsername(raw)
	if err != nil {
		return ChosenUsername{}, s.refuseUsername(ctx, eventID, err)
	}

	// The ticket may have been revoked since identification, so the claim is
	// re-checked at the write rather than trusted from the token.
	live, err := s.tickets.HoldsLiveTicketAt(ctx, eventID, email)
	if err != nil {
		return ChosenUsername{}, err
	}
	if !live {
		return ChosenUsername{}, s.refuseUsername(ctx, eventID, errVisitorNotRegistered())
	}

	var saved string
	err = db.InTx(ctx, s.pool, func(txCtx context.Context, tx pgx.Tx) error {
		repo := s.repo.WithTx(tx)
		stored, err := repo.SetVisitorUsername(txCtx, eventID, email, username)
		switch {
		case errors.Is(err, ErrUsernameTaken):
			return apperr.Conflict(apperr.CodeUsernameTaken, "This username is already taken.")
		case errors.Is(err, ErrUsernameShape):
			// The CHECK caught something the rule above admitted — the two must
			// agree, and when they do not the DATABASE is right.
			return errUsernameField("Choose a name of 3 to 24 letters, digits, spaces, dots, underscores or hyphens.")
		case err != nil:
			return err
		}
		saved = stored

		// The board, the chip and every staff list show the new name within one
		// frame (FR-034). Registered after COMMIT: a stream woken by a name that
		// then rolled back would show a name nobody chose.
		db.AfterCommit(txCtx, func(context.Context) { s.announce(eventID, email) })
		return nil
	})
	if err != nil {
		return ChosenUsername{}, s.refuseUsername(ctx, eventID, err)
	}

	// No name and no address in the record (FR-074): what happened, and where.
	s.log.InfoContext(ctx, "visitor username saved",
		"route", "visitor.username", "outcome", "saved", "event_id", eventID.String())
	return ChosenUsername{Username: saved, UsernameIsDefault: false}, nil
}

// refuseUsername records WHY a save was refused — the code, never the name.
func (s *Service) refuseUsername(ctx context.Context, eventID uuid.UUID, err error) error {
	outcome := "error"
	var appErr *apperr.Error
	if errors.As(err, &appErr) {
		outcome = appErr.Code
	}
	s.log.InfoContext(ctx, "visitor username refused",
		"route", "visitor.username", "outcome", outcome, "event_id", eventID.String())
	return err
}

// visitorUsername trims and checks a typed name, with the sentence the dialog
// shows for whichever rule it broke (FR-035).
func visitorUsername(raw string) (string, error) {
	username := strings.TrimSpace(raw)
	switch {
	case username == "":
		return "", errUsernameField("Username must not be empty")
	case !usernameShape.MatchString(username):
		return "", errUsernameField("Choose a name of 3 to 24 letters, digits, spaces, dots, underscores or hyphens.")
	case defaultShape.MatchString(username):
		// Named for what it collides with, because "invalid" would send a
		// visitor looking for a forbidden character that is not there.
		return "", errUsernameField("That name is reserved: it looks like an automatic name.")
	}
	return username, nil
}

func errUsernameField(message string) error {
	return apperr.BadRequest(apperr.CodeValidation, message).
		WithData(map[string]string{"username": message})
}

// ResetUsername returns a visitor to their own default handle (FR-041).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE REMEDY FOR THE RENAME EXPOSURE PRINCIPLE XII ACCEPTS.
//
// Anyone who knows an attendee's address can identify as them and rename them,
// and that is the accepted cost of an identity with no proof of possession. What
// makes it acceptable is that it is REVERSIBLE by staff in one action — this
// one — and that the name freed is immediately available again.
//
// It DELETES the chosen row rather than writing the default name into it. The
// display name is `COALESCE(chosen, default)`, so removing it restores the
// automatic handle under the CURRENT prefix and lets every later prefix change
// reach it; storing the text would freeze one visitor out of the next rename.
// ─────────────────────────────────────────────────────────────────────────────
//
// It is IDEMPOTENT. Resetting a visitor who has no chosen name is the state the
// caller asked for, so it succeeds and says what the visitor is now called.
func (s *Service) ResetUsername(ctx context.Context, eventID uuid.UUID, rawEmail string) (ChosenUsername, error) {
	email, err := visitorEmail(rawEmail)
	if err != nil {
		return ChosenUsername{}, err
	}

	// Staff may only reset somebody who is actually at this event: an address
	// with no ticket here has no default handle to return to, and accepting it
	// would let the endpoint confirm which addresses exist.
	held, err := s.tickets.HoldsTicketAt(ctx, eventID, email)
	if err != nil {
		return ChosenUsername{}, err
	}
	if !held {
		return ChosenUsername{}, errVisitorNotRegistered()
	}

	removed, err := s.repo.ClearVisitorUsername(ctx, eventID, email)
	if err != nil {
		return ChosenUsername{}, err
	}
	if removed {
		// Only when something actually changed: a second reset moves no name,
		// and waking every open board for it would be noise.
		s.announce(eventID, email)
	}

	handle, err := s.handleOf(ctx, eventID, email)
	if err != nil {
		return ChosenUsername{}, err
	}

	s.log.InfoContext(ctx, "visitor username reset",
		"route", "admin.username.reset", "outcome", "reset",
		"event_id", eventID.String(), "changed", removed)

	return ChosenUsername{Username: handle.Username, UsernameIsDefault: !handle.Chosen}, nil
}
