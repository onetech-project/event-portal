package points

import (
	"sync"

	"github.com/google/uuid"
)

// LiveHub fans a "the ranking moved" signal out to every open stream on an
// event (spec 027 FR-176).
//
// ─────────────────────────────────────────────────────────────────────────────
// IN-PROCESS, AND THAT IS A CONSTITUTIONAL CONSTRAINT RATHER THAN A SHORTCUT.
//
// Principle VI puts Redis pub/sub out of scope by name, alongside "queue
// systems" — so the conventional fan-out is unavailable without amending the
// constitution. SSE itself is a transport and is on no exclusion list, so the
// signal travels through this process and nothing else.
//
// THE LIMIT THIS ACCEPTS, RECORDED WHERE IT BITES: this works because the
// deployment is a SINGLE PROCESS. Principle VI rules out orchestration
// platforms, so there is no second instance today. The day there is one, a sale
// handled by instance A will not reach a browser streaming from instance B, and
// that browser will sit on a stale ranking with no error to show for it. The
// fix then is the amendment we did not take now.
// ─────────────────────────────────────────────────────────────────────────────
//
// It carries NO STANDINGS. Subscribers are told that something moved and read
// the ranking themselves, so there is one query producing the leaderboard rather
// than a second shape maintained alongside it — and no way for the two to
// disagree about what a standing is.
//
// It does carry WHO moved, for subscribers that ask (spec 029 research R9). The
// public board tells a visitor "your entry changed" so their own total refreshes
// without every viewer re-reading on every sale. Those emails stay inside this
// process: the public stream turns them into the viewer's own opaque entry id,
// and sends nobody else's.
type LiveHub struct {
	mu          sync.RWMutex
	subscribers map[uuid.UUID]map[*liveSubscriber]struct{}
}

// liveSubscriber is one open stream. `track` is off for a plain Subscribe, so a
// stream that never drains never accumulates a pending set either.
type liveSubscriber struct {
	ch    chan struct{}
	track bool

	mu     sync.Mutex
	emails map[string]struct{}
	all    bool
}

// NewLiveHub returns an empty hub. One per process.
func NewLiveHub() *LiveHub {
	return &LiveHub{subscribers: map[uuid.UUID]map[*liveSubscriber]struct{}{}}
}

// LiveChanges is a subscription that also reports which emails moved.
type LiveChanges struct {
	sub   *liveSubscriber
	close func()
}

// C is the wake-up channel, with the same depth-one semantics as Subscribe.
func (c *LiveChanges) C() <-chan struct{} { return c.sub.ch }

// Drain returns every email published since the last drain, and whether a
// publish named no email at all — which means every entry may have changed (a
// prefix re-issue renames everyone). It resets both.
//
// Coalescing loses nothing: several publishes between two drains merge into one
// set, so a stream that woke once still learns about every email.
func (c *LiveChanges) Drain() (emails []string, all bool) {
	c.sub.mu.Lock()
	defer c.sub.mu.Unlock()
	for email := range c.sub.emails {
		emails = append(emails, email)
	}
	all = c.sub.all
	c.sub.emails = map[string]struct{}{}
	c.sub.all = false
	return emails, all
}

// Close unsubscribes. The caller MUST call it, as with Subscribe.
func (c *LiveChanges) Close() { c.close() }

// SubscribeChanges is Subscribe plus the set of emails that moved.
func (h *LiveHub) SubscribeChanges(eventID uuid.UUID) *LiveChanges {
	sub := &liveSubscriber{ch: make(chan struct{}, 1), track: true, emails: map[string]struct{}{}}
	return &LiveChanges{sub: sub, close: h.add(eventID, sub)}
}

// Subscribe registers interest in one event's ranking and returns the channel
// to select on plus the function that removes it.
//
// The caller MUST call the returned function — a stream that goes away without
// unsubscribing leaves its channel in the map, and every later publish writes to
// a reader that will never drain it. Buffered depth 1 keeps that from blocking
// anything, but the entry itself would leak for the life of the process.
func (h *LiveHub) Subscribe(eventID uuid.UUID) (<-chan struct{}, func()) {
	// Buffered, depth ONE. A subscriber that has not yet drained its previous
	// signal does not need a second one queued: "something moved" is not
	// cumulative, and one pending wake-up produces exactly the same re-read as
	// five would.
	sub := &liveSubscriber{ch: make(chan struct{}, 1)}
	return sub.ch, h.add(eventID, sub)
}

// add registers a subscriber and returns the function that removes it.
func (h *LiveHub) add(eventID uuid.UUID, sub *liveSubscriber) func() {
	h.mu.Lock()
	if h.subscribers[eventID] == nil {
		h.subscribers[eventID] = map[*liveSubscriber]struct{}{}
	}
	h.subscribers[eventID][sub] = struct{}{}
	h.mu.Unlock()

	return func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if set, ok := h.subscribers[eventID]; ok {
			delete(set, sub)
			// The event's map goes too when its last stream leaves, so an
			// instance that has served a thousand events does not hold a
			// thousand empty maps.
			if len(set) == 0 {
				delete(h.subscribers, eventID)
			}
		}
	}
}

// Publish wakes every stream on one event.
//
// ─────────────────────────────────────────────────────────────────────────────
// NON-BLOCKING, ALWAYS. A SLOW BROWSER MUST NOT SLOW A SALE.
//
// The send is a select with a default, so a subscriber whose buffer is already
// full is skipped rather than waited on. Dropping is CORRECT here and not a
// compromise: the pending signal it already holds will produce the same re-read,
// so the skipped wake-up carries no information that is lost.
//
// A blocking send would put a cashier's transaction behind a browser on a
// train, which is the same failure mode Principle IV's "no network call inside a
// transaction" rule exists to prevent — and this is called after commit
// precisely so it is outside one.
// ─────────────────────────────────────────────────────────────────────────────
//
// `emails` names whose standing moved; none means every entry may have (spec
// 029). Only subscriptions from SubscribeChanges record them.
func (h *LiveHub) Publish(eventID uuid.UUID, emails ...string) {
	h.mu.RLock()
	defer h.mu.RUnlock()

	for sub := range h.subscribers[eventID] {
		if sub.track {
			sub.mu.Lock()
			if len(emails) == 0 {
				sub.all = true
			}
			for _, email := range emails {
				sub.emails[email] = struct{}{}
			}
			sub.mu.Unlock()
		}
		select {
		case sub.ch <- struct{}{}:
		default:
		}
	}
}

// Listeners reports how many streams are open on an event. For tests and for
// the health surface; nothing in the request path reads it.
func (h *LiveHub) Listeners(eventID uuid.UUID) int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.subscribers[eventID])
}
