package auth

import (
	"sync"
	"time"
)

// Lockout refuses an identifier after repeated sign-in failures.
//
// # Why this exists at all
//
// The sign-in design uses a 6-digit PIN. A six-digit secret has a million
// values, which a script exhausts in minutes — so for this product a lockout is
// mandatory rather than a hardening extra (FR-032). A per-address rate limit
// does not substitute for it: an attacker with a hundred addresses gets a
// hundred allowances against one account, and the account limit is the only
// thing that notices they are all aimed at the same door.
//
// # It is per-process, and that is a real limitation
//
// State lives in this process. Behind N instances an attacker gets N times the
// attempts before locking. That is a constant factor, not a change in kind —
// against a million-value secret, three instances turn 5 attempts into 15 — so
// the guarantee survives, and putting this in Redis would make sign-in depend
// on a store the constitution requires the product to work without. Said out
// loud here rather than discovered later.
//
// # It never says whether an identifier exists
//
// Failures are counted for whatever string was submitted, real account or not.
// Counting only known accounts would make the lockout itself an enumeration
// oracle: "this one locks, that one never does" answers the question the
// refusal message is careful not to.
type Lockout struct {
	threshold int
	window    time.Duration

	mu      sync.Mutex
	entries map[string]*lockoutEntry
}

type lockoutEntry struct {
	failures int
	// touched is when the entry last changed, and it drives BOTH the forgetting
	// of old failures and the expiry of a lock. One clock, deliberately: a
	// separate "remember failures" window shorter than the lock would let a
	// locked identifier quietly reset its own count while still locked, and the
	// lock would then lift early for a reason nobody could see.
	touched time.Time
}

// NewLockout builds a lockout. A threshold below 1 or a non-positive window
// disables it, which is what makes the disabled configuration a substitution
// rather than a nil check at every call site.
func NewLockout(threshold int, window time.Duration) *Lockout {
	if threshold < 1 || window <= 0 {
		return &Lockout{}
	}
	return &Lockout{threshold: threshold, window: window, entries: map[string]*lockoutEntry{}}
}

// Enabled reports whether this lockout does anything.
func (l *Lockout) Enabled() bool { return l != nil && l.entries != nil }

// Locked reports whether an identifier is currently refused, and for how long.
//
// Checked BEFORE the password is compared, so a locked account cannot be probed
// even with the right credential.
func (l *Lockout) Locked(identifier string) (bool, time.Duration) {
	if !l.Enabled() {
		return false, 0
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	e, ok := l.entries[identifier]
	if !ok {
		return false, 0
	}
	if elapsed := time.Since(e.touched); elapsed >= l.window {
		delete(l.entries, identifier)
		return false, 0
	}
	if e.failures < l.threshold {
		return false, 0
	}
	return true, l.window - time.Since(e.touched)
}

// Fail records a failed attempt and reports whether it caused a lock.
func (l *Lockout) Fail(identifier string) bool {
	if !l.Enabled() {
		return false
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	l.evictExpired()

	e, ok := l.entries[identifier]
	if !ok || time.Since(e.touched) >= l.window {
		e = &lockoutEntry{}
		l.entries[identifier] = e
	}
	e.failures++
	e.touched = time.Now()
	return e.failures >= l.threshold
}

// Succeed clears an identifier's failures.
//
// It is called only AFTER a successful sign-in, which is why a locked account
// cannot clear itself: Locked is consulted first and refuses before the
// password is ever compared.
func (l *Lockout) Succeed(identifier string) {
	if !l.Enabled() {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.entries, identifier)
}

// evictExpired keeps the map from growing without bound under a sweep across
// many identifiers — which is exactly the traffic pattern this defends against,
// so unbounded growth here would be a memory exhaustion vector reachable by the
// attack the lockout exists to stop. Called on write only; reads evict their
// own key as they find it.
func (l *Lockout) evictExpired() {
	for k, e := range l.entries {
		if time.Since(e.touched) >= l.window {
			delete(l.entries, k)
		}
	}
}
