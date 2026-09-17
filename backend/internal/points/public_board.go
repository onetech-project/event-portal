package points

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/shopspring/decimal"
)

// PublicBoardSize is how many places the public board carries, and the line
// below which nobody is named in any public response (spec 029 FR-004, FR-007).
const PublicBoardSize = 20

// publicBoardMinInterval is the most often one event's board is re-read for its
// live subscribers, however fast points move. One second keeps FR-011's
// five-second freshness with room to spare (research R9).
const publicBoardMinInterval = time.Second

// boardEntry is one place in the top twenty as this domain holds it — WITH the
// email, which never leaves the process. The public shape is PublicEntry.
type boardEntry struct {
	Email    string
	Rank     int
	Username string
	Points   decimal.Decimal
	EntryID  string
}

// PublicEntry is one place on the public board. It names nobody: no email, no
// real name, no balance and no time (FR-005).
type PublicEntry struct {
	EntryID  string          `json:"entry_id"`
	Rank     int             `json:"rank"`
	Username string          `json:"username"`
	Points   decimal.Decimal `json:"points"`
}

// PublicBoard is the whole public board for one event.
type PublicBoard struct {
	Event           EventRef
	EndsAt          time.Time
	PointsPerUpload decimal.Decimal
	MissionEnabled  bool
	Entries         []PublicEntry
}

// topOfBoard reads the top twenty with their emails, display names and entry
// ids, plus the settings they were ranked under. The one read the public board,
// the visitor's standing and the live frames all share, so the three can never
// disagree about who is where.
func (s *Service) topOfBoard(ctx context.Context, eventID uuid.UUID) ([]boardEntry, Settings, error) {
	settings, err := s.repo.Settings(ctx, eventID)
	if err != nil {
		return nil, Settings{}, err
	}
	window := LeaderboardWindow{From: settings.LeaderboardFrom, To: settings.LeaderboardTo}

	standings, ok := s.cachedRanking(ctx, eventID, window, PublicBoardSize)
	if !ok {
		standings, err = s.rankFromLedger(ctx, eventID, window, PublicBoardSize)
		if err != nil {
			return nil, Settings{}, err
		}
	}
	if len(standings) > PublicBoardSize {
		standings = standings[:PublicBoardSize]
	}

	emails := make([]string, 0, len(standings))
	for _, standing := range standings {
		emails = append(emails, standing.Email)
	}
	handles, err := s.repo.HandlesForEmails(ctx, eventID, emails)
	if err != nil {
		return nil, Settings{}, err
	}

	entries := make([]boardEntry, 0, len(standings))
	for i, standing := range standings {
		email := CanonicalEmail(standing.Email)
		entries = append(entries, boardEntry{
			Email: email,
			// Position in the top twenty, 1-based. The ranking arrives ordered by
			// FR-129's tie-break, so the index IS the rank and ranks never repeat.
			Rank:     i + 1,
			Username: handles[email].Username,
			Points:   standing.Points,
			EntryID:  s.visitorTokens.EntryID(eventID, email),
		})
	}
	return entries, settings, nil
}

// PublicBoard answers the public leaderboard (spec 029 FR-004–FR-010, R7).
//
// An unpublished or unknown event is ErrNotFound, which the handler turns into
// the same 404 the event page gives.
func (s *Service) PublicBoard(ctx context.Context, eventID uuid.UUID) (PublicBoard, error) {
	if s.events == nil {
		return PublicBoard{}, errors.New("points: no event provider attached")
	}
	event, err := s.events.PublishedEvent(ctx, eventID)
	if err != nil {
		return PublicBoard{}, err
	}

	top, settings, err := s.topOfBoard(ctx, eventID)
	if err != nil {
		return PublicBoard{}, err
	}

	return PublicBoard{
		Event:           event,
		EndsAt:          endsAt(settings, event),
		PointsPerUpload: settings.SocialPointsPerUpload,
		MissionEnabled:  settings.SocialUploadLimit > 0 && !windowClosed(settings, time.Now()),
		Entries:         publicEntries(top),
	}, nil
}

// publicEntries strips everything but what the public may see.
func publicEntries(top []boardEntry) []PublicEntry {
	out := make([]PublicEntry, 0, len(top))
	for _, entry := range top {
		out = append(out, PublicEntry{
			EntryID: entry.EntryID, Rank: entry.Rank, Username: entry.Username, Points: entry.Points,
		})
	}
	return out
}

// endsAt is what the countdown counts to: the leaderboard window's end, or the
// event's own when the window has none (research R21).
func endsAt(settings Settings, event EventRef) time.Time {
	if settings.LeaderboardTo != nil {
		return *settings.LeaderboardTo
	}
	return event.EndDate
}

// windowClosed reports whether earning has ended at `now`. The window is
// half-open, [from, to).
func windowClosed(settings Settings, now time.Time) bool {
	return settings.LeaderboardTo != nil && !now.Before(*settings.LeaderboardTo)
}

// --- The live public board (research R9) ------------------------------------

// boardBroadcaster fans ONE ranking read per change out to every public stream
// on an event.
//
// ─────────────────────────────────────────────────────────────────────────────
// ONE READ PER CHANGE, NOT ONE PER VIEWER.
//
// The staff stream re-reads the leaderboard per subscriber per signal, which is
// right for a handful of admins and wrong for a venue of phones. Here a single
// goroutine per event subscribes to the hub once, reads the top twenty at most
// once a second, encodes the entries once, and hands every subscriber the same
// bytes. It stops when the last subscriber leaves.
//
// The only per-subscriber part is `changed`: the viewer's OWN entry id when
// their total or name moved, and nothing else. No frame carries another
// participant's id, so nobody below rank twenty is ever named (FR-007).
// ─────────────────────────────────────────────────────────────────────────────
type boardBroadcaster struct {
	svc *Service

	mu     sync.Mutex
	events map[uuid.UUID]*eventBoard
}

type eventBoard struct {
	subscribers map[*boardSubscriber]struct{}
	stop        chan struct{}
}

type boardSubscriber struct {
	email   string // canonical; empty for an anonymous viewer
	entryID string
	frames  chan []byte

	mu         sync.Mutex
	ownChanged bool // a change of theirs not yet delivered in a frame
}

func newBoardBroadcaster(svc *Service) *boardBroadcaster {
	return &boardBroadcaster{svc: svc, events: map[uuid.UUID]*eventBoard{}}
}

// SubscribePublicBoard opens one viewer's live feed for an event. `email` is the
// identified visitor's canonical address, or empty for an anonymous viewer.
//
// The caller MUST call the returned function when the stream ends; the last one
// to do so stops the event's broadcaster.
func (s *Service) SubscribePublicBoard(eventID uuid.UUID, email string) (<-chan []byte, func()) {
	sub := &boardSubscriber{email: email, frames: make(chan []byte, 1)}
	if email != "" {
		sub.entryID = s.visitorTokens.EntryID(eventID, email)
	}
	return sub.frames, s.boards.add(eventID, sub)
}

func (b *boardBroadcaster) add(eventID uuid.UUID, sub *boardSubscriber) func() {
	b.mu.Lock()
	board, ok := b.events[eventID]
	if !ok {
		board = &eventBoard{subscribers: map[*boardSubscriber]struct{}{}, stop: make(chan struct{})}
		b.events[eventID] = board
		// Subscribed to the hub HERE, synchronously, not inside the goroutine: a
		// change published the instant after the first viewer arrives would
		// otherwise race the goroutine's start and never reach anyone.
		go b.run(eventID, board, b.svc.live.SubscribeChanges(eventID))
	}
	board.subscribers[sub] = struct{}{}
	b.mu.Unlock()

	var once sync.Once
	return func() {
		once.Do(func() {
			b.mu.Lock()
			defer b.mu.Unlock()
			delete(board.subscribers, sub)
			if len(board.subscribers) == 0 {
				close(board.stop)
				delete(b.events, eventID)
			}
		})
	}
}

// Subscribers reports how many public streams are open on an event. For tests.
func (s *Service) PublicBoardSubscribers(eventID uuid.UUID) int {
	s.boards.mu.Lock()
	defer s.boards.mu.Unlock()
	if board, ok := s.boards.events[eventID]; ok {
		return len(board.subscribers)
	}
	return 0
}

// run is one event's broadcaster.
func (b *boardBroadcaster) run(eventID uuid.UUID, board *eventBoard, changes *LiveChanges) {
	defer changes.Close()

	var lastRead time.Time
	for {
		select {
		case <-board.stop:
			return
		case <-changes.C():
		}

		// Coalesce: at most one read per interval. Signals arriving while this
		// waits land in the same drain below, so none is lost.
		if wait := publicBoardMinInterval - time.Since(lastRead); wait > 0 {
			select {
			case <-board.stop:
				return
			case <-time.After(wait):
			}
		}

		emails, all := changes.Drain()
		lastRead = time.Now()
		entries, err := b.encodeEntries(eventID)
		if err != nil {
			b.svc.log.Warn("public leaderboard frame not built; viewers keep the last one",
				"event_id", eventID.String(), "error", err.Error())
			continue
		}
		b.fanOut(board, entries, emails, all)
	}
}

func (b *boardBroadcaster) encodeEntries(eventID uuid.UUID) ([]byte, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	top, _, err := b.svc.topOfBoard(ctx, eventID)
	if err != nil {
		return nil, err
	}
	return json.Marshal(publicEntries(top))
}

// fanOut sends each subscriber the shared entries plus its own `changed`.
//
// A subscriber whose buffer is full is skipped rather than waited on — a slow
// phone must not delay every other viewer — and its pending own-change is KEPT,
// so the next frame it does receive still tells it to refresh.
func (b *boardBroadcaster) fanOut(board *eventBoard, entries []byte, emails []string, all bool) {
	moved := make(map[string]struct{}, len(emails))
	for _, email := range emails {
		moved[CanonicalEmail(email)] = struct{}{}
	}

	b.mu.Lock()
	subscribers := make([]*boardSubscriber, 0, len(board.subscribers))
	for sub := range board.subscribers {
		subscribers = append(subscribers, sub)
	}
	b.mu.Unlock()

	for _, sub := range subscribers {
		sub.mu.Lock()
		if sub.email != "" {
			if _, ok := moved[sub.email]; ok || all {
				sub.ownChanged = true
			}
		}
		changed := "[]"
		if sub.ownChanged {
			changed = fmt.Sprintf("[%q]", sub.entryID)
		}
		frame := []byte(fmt.Sprintf(`{"entries":%s,"changed":%s}`, entries, changed))
		select {
		case sub.frames <- frame:
			sub.ownChanged = false
		default:
		}
		sub.mu.Unlock()
	}
}

// PublicBoardFrame encodes the frame a newly connected viewer receives first:
// the current board, and no change of theirs to report.
func (s *Service) PublicBoardFrame(ctx context.Context, eventID uuid.UUID) ([]byte, error) {
	top, _, err := s.topOfBoard(ctx, eventID)
	if err != nil {
		return nil, err
	}
	entries, err := json.Marshal(publicEntries(top))
	if err != nil {
		return nil, err
	}
	return []byte(fmt.Sprintf(`{"entries":%s,"changed":[]}`, entries)), nil
}
