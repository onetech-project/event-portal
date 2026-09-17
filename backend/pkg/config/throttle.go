package config

import (
	"fmt"
	"net"
	"os"
	"strings"
	"time"
)

// Throttle configuration (Constitution Principle IX).
//
// Every threshold here was a compiled-in constant until spec 018. The rules the
// principle imposes and this file implements: defaults reproduce the shipped
// values exactly, a master switch plus a per-surface switch with precedence
// stated once, and invalid configuration refuses startup naming the setting —
// and, where one exists, naming the value that would work.

// ThrottlePolicy configures one rate-shaped surface: a sustained allowance in
// requests per second, plus a short-term burst above it.
type ThrottlePolicy struct {
	Enabled bool
	Rate    float64
	Burst   int
}

// Active is the ONLY place the master/per-surface precedence is expressed, so it
// cannot be recombined differently at different call sites (spec 018 FR-009).
func (p ThrottlePolicy) Active(master bool) bool { return master && p.Enabled }

// RefillWindow is how long an emptied bucket takes to refill completely. It is
// the quantity the shared idle-retention must exceed: evicting a key before it
// refills silently forgives a caller who is still meant to be waiting.
func (p ThrottlePolicy) RefillWindow() time.Duration {
	if p.Rate <= 0 {
		return 0
	}
	return time.Duration(float64(p.Burst) / p.Rate * float64(time.Second))
}

// CooldownPolicy configures the guest ticket-email resend.
//
// Rate-shaped underneath, but configured as the wait itself: that duration is
// what a refusal reports and what the confirmation screen counts down, and
// "one per 0.0166 requests per second" is a value no operator can check by eye.
type CooldownPolicy struct {
	Enabled bool
	Window  time.Duration
	Burst   int
}

func (p CooldownPolicy) Active(master bool) bool { return master && p.Enabled }

// Rate converts the window into the requests-per-second the token bucket takes.
// Window=60s, Burst=1 reproduces the previous constant 1.0/60.0 exactly.
func (p CooldownPolicy) Rate() float64 {
	if p.Window <= 0 {
		return 0
	}
	return 1 / p.Window.Seconds()
}

// StreamPolicy configures the live payment-status connection cap.
//
// A ceiling on concurrent held-open connections, not a rate. It gets its own
// type so it can never be handed an allowance and a burst it has no meaning for
// (spec 018 FR-004), and it retains no idle state: the accounting is released
// when the connection closes, so the retention setting does not reach it.
type StreamPolicy struct {
	Enabled  bool
	MaxConns int
}

func (p StreamPolicy) Active(master bool) bool { return master && p.Enabled }

// LockoutPolicy configures staff sign-in lockout (spec 027 FR-032).
//
// It is not rate-shaped and gets its own type for the same reason StreamPolicy
// does: it counts CONSECUTIVE FAILURES for one identifier, where a rate limit
// counts requests from one address. The two guard different things and must not
// be handed each other's numbers — an address limit does nothing against a
// distributed attempt on one account, and an account limit does nothing against
// one address sweeping many accounts. Both are wired.
//
// Mandatory rather than optional here: the sign-in design uses a 6-digit PIN,
// and a six-digit secret with no lockout is a secret with a million guesses.
type LockoutPolicy struct {
	Enabled bool
	// Threshold is how many consecutive failures lock an identifier.
	Threshold int
	// Window is both how long a lock lasts and how long failures are remembered.
	// One duration, not two: a "remember" window shorter than the lock would let
	// a locked account silently reset its own count while still locked.
	Window time.Duration
}

func (p LockoutPolicy) Active(master bool) bool { return master && p.Enabled }

// ThrottleConfig is the whole subsystem, travelling as one value into main.go.
type ThrottleConfig struct {
	// Enabled is the master switch. False disables every surface below
	// regardless of its own switch.
	Enabled bool
	// IdleTTL is how long untouched per-key state is retained. ONE setting
	// shared by every surface that retains state, matching the single shared
	// constant it replaces.
	IdleTTL time.Duration

	Book         ThrottlePolicy
	Availability ThrottlePolicy
	Checkout     ThrottlePolicy
	Register     ThrottlePolicy
	Resend       CooldownPolicy
	StatusStream StreamPolicy
	// StaffLogin throttles the sign-in surface per client address. Spec 027
	// FR-032; before it, staff sign-in had no limit of any kind.
	StaffLogin ThrottlePolicy
	// Lockout refuses one identifier after repeated failures, which is a
	// different guarantee from StaffLogin above and not a substitute for it.
	Lockout LockoutPolicy

	// Spec 029. The visitor surface is unauthenticated by design (Principle
	// XII), so each of its writes carries its own per-address switch.
	//
	// None of these is the daily story ALLOWANCE. That one keys on an email any
	// caller can type, and a limit keyed on a value the caller sets is not a
	// throttle (Principle IX) — it lives in the database, not here.
	VisitorIdentify ThrottlePolicy
	VisitorUsername ThrottlePolicy
	VisitorSubmit   ThrottlePolicy
	// LeaderboardStream caps concurrent public board streams per address, the
	// same held-open shape as StatusStream.
	LeaderboardStream StreamPolicy
}

// ratePolicies returns the rate-shaped surfaces with the names their
// settings carry, for validation and for the startup report.
func (t ThrottleConfig) ratePolicies() []struct {
	name   string
	policy ThrottlePolicy
} {
	return []struct {
		name   string
		policy ThrottlePolicy
	}{
		{"RATE_LIMIT_BOOK", t.Book},
		{"RATE_LIMIT_AVAILABILITY", t.Availability},
		{"RATE_LIMIT_CHECKOUT", t.Checkout},
		{"RATE_LIMIT_REGISTER", t.Register},
		{"RATE_LIMIT_STAFF_LOGIN", t.StaffLogin},
		{"RATE_LIMIT_VISITOR_IDENTIFY", t.VisitorIdentify},
		{"RATE_LIMIT_VISITOR_USERNAME", t.VisitorUsername},
		{"RATE_LIMIT_VISITOR_SUBMIT", t.VisitorSubmit},
	}
}

// throttle reads every throttle setting. Defaults are the constants that were
// compiled into cmd/api/main.go and internal/payment/stream.go before spec 018,
// carried across verbatim — 0.33 is 0.33, not one third.
func (l *loader) throttle() ThrottleConfig {
	return ThrottleConfig{
		Enabled: l.boolean("RATE_LIMIT_ENABLED", true),
		IdleTTL: l.duration("RATE_LIMIT_IDLE_TTL", 3*time.Minute),

		Book: ThrottlePolicy{
			Enabled: l.boolean("RATE_LIMIT_BOOK_ENABLED", true),
			Rate:    l.float("RATE_LIMIT_BOOK_RATE", 0.33),
			Burst:   l.integer("RATE_LIMIT_BOOK_BURST", 5),
		},
		Availability: ThrottlePolicy{
			Enabled: l.boolean("RATE_LIMIT_AVAILABILITY_ENABLED", true),
			Rate:    l.float("RATE_LIMIT_AVAILABILITY_RATE", 1.0),
			Burst:   l.integer("RATE_LIMIT_AVAILABILITY_BURST", 10),
		},
		Checkout: ThrottlePolicy{
			Enabled: l.boolean("RATE_LIMIT_CHECKOUT_ENABLED", true),
			Rate:    l.float("RATE_LIMIT_CHECKOUT_RATE", 0.2),
			Burst:   l.integer("RATE_LIMIT_CHECKOUT_BURST", 3),
		},
		// Free registration (spec 022). Checkout's sustained RATE, because the
		// surface is at least as expensive — it deducts quota AND sends real mail,
		// and it is unauthenticated — but a much larger BURST, because unlike
		// checkout it is legitimately used many times in a row.
		//
		// FR-023 removed the one-address-per-event rule, so submitting this form
		// repeatedly from one device is now the intended way to register a group.
		// At checkout's burst of 3 the fourth guest is told "Too many attempts",
		// which is the feature refusing its own use case. 10 clears a realistic
		// group in one sitting.
		//
		// The sustained rate deliberately does NOT move with it. Burst governs how
		// large a legitimate group may be; rate governs bulk abuse through the
		// unlisted link, and with no per-address rule left this throttle is the
		// only thing bounding that at all (FR-034). Ceiling stays 12/min.
		//
		// 10 burst / 0.2 per second is a 50s full refill, still comfortably under
		// RATE_LIMIT_IDLE_TTL's 3-minute default — that relationship is validated
		// below and startup REFUSES if it inverts (FR-034a).
		Register: ThrottlePolicy{
			Enabled: l.boolean("RATE_LIMIT_REGISTER_ENABLED", true),
			Rate:    l.float("RATE_LIMIT_REGISTER_RATE", 0.2),
			Burst:   l.integer("RATE_LIMIT_REGISTER_BURST", 10),
		},
		Resend: CooldownPolicy{
			Enabled: l.boolean("RATE_LIMIT_RESEND_ENABLED", true),
			Window:  l.duration("RATE_LIMIT_RESEND_WINDOW", time.Minute),
			Burst:   l.integer("RATE_LIMIT_RESEND_BURST", 1),
		},
		StatusStream: StreamPolicy{
			Enabled:  l.boolean("RATE_LIMIT_STATUS_STREAM_ENABLED", true),
			MaxConns: l.integer("RATE_LIMIT_STATUS_STREAM_MAX_CONNS", 10),
		},
		// Staff sign-in (spec 027). Checkout's sustained rate with a slightly
		// larger burst: a member of staff mistyping a PIN twice and getting it
		// right on the third go is ordinary, and refusing them would put an
		// operator on a phone call at the busiest moment of an event. 5 burst /
		// 0.2 per second refills in 25s, well inside the 3-minute retention the
		// validation below insists on.
		StaffLogin: ThrottlePolicy{
			Enabled: l.boolean("RATE_LIMIT_STAFF_LOGIN_ENABLED", true),
			Rate:    l.float("RATE_LIMIT_STAFF_LOGIN_RATE", 0.2),
			Burst:   l.integer("RATE_LIMIT_STAFF_LOGIN_BURST", 5),
		},
		// Lockout thresholds. Five failures is the widely-used default and is
		// generous against a 6-digit PIN; fifteen minutes is long enough to make
		// brute force pointless and short enough that a genuine operator is not
		// out of action for the evening.
		Lockout: LockoutPolicy{
			Enabled:   l.boolean("AUTH_LOCKOUT_ENABLED", true),
			Threshold: l.integer("AUTH_LOCKOUT_THRESHOLD", 5),
			Window:    l.duration("AUTH_LOCKOUT_WINDOW", 15*time.Minute),
		},
		// Visitor identification (spec 029 R17). It confirms whether an address
		// attended, so it is the enumeration-sensitive surface and gets the
		// tightest rate that still lets someone retype a mistyped email a few
		// times. 5 burst / 0.2 per second refills in 25s.
		VisitorIdentify: ThrottlePolicy{
			Enabled: l.boolean("RATE_LIMIT_VISITOR_IDENTIFY_ENABLED", true),
			Rate:    l.float("RATE_LIMIT_VISITOR_IDENTIFY_RATE", 0.2),
			Burst:   l.integer("RATE_LIMIT_VISITOR_IDENTIFY_BURST", 5),
		},
		// Username changes: the rename exposure Principle XII accepts is bounded
		// by this, not prevented by it.
		VisitorUsername: ThrottlePolicy{
			Enabled: l.boolean("RATE_LIMIT_VISITOR_USERNAME_ENABLED", true),
			Rate:    l.float("RATE_LIMIT_VISITOR_USERNAME_RATE", 0.2),
			Burst:   l.integer("RATE_LIMIT_VISITOR_USERNAME_BURST", 5),
		},
		// Story mission: one mission is a credential call followed by a submit,
		// so the burst is looser than identification's. Refills in 20s.
		VisitorSubmit: ThrottlePolicy{
			Enabled: l.boolean("RATE_LIMIT_VISITOR_SUBMIT_ENABLED", true),
			Rate:    l.float("RATE_LIMIT_VISITOR_SUBMIT_RATE", 0.5),
			Burst:   l.integer("RATE_LIMIT_VISITOR_SUBMIT_BURST", 10),
		},
		// A visitor may have the board open on a phone and a laptop, and a venue
		// screen shares an address with nobody. Four covers that without letting
		// one address hold the process's fan-out open.
		LeaderboardStream: StreamPolicy{
			Enabled:  l.boolean("RATE_LIMIT_LEADERBOARD_STREAM_ENABLED", true),
			MaxConns: l.integer("RATE_LIMIT_LEADERBOARD_STREAM_MAX_CONNS", 4),
		},
	}
}

// The deprecated-alias mechanism was removed with the public ticket lookup
// (FR-140). It existed for exactly one migration — spec 018 FR-006a, keeping
// TICKET_LOOKUP_RATE_LIMIT working after the RATE_LIMIT_* rename — and that
// setting's route no longer exists, so the facility had no subject left and no
// way to be tested. A future rename should reintroduce it alongside its first
// real user rather than carrying an untested helper for one that may never come.

// cidrs parses a comma-separated CIDR list. Empty is the default and means the
// client address comes from the connection alone.
func (l *loader) cidrs(key string) []string {
	raw := os.Getenv(key)
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	var out []string
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if _, _, err := net.ParseCIDR(part); err != nil {
			l.errs = append(l.errs, fmt.Errorf(
				"%s entry %q is not a CIDR block such as 10.0.0.0/8", key, part))
			continue
		}
		out = append(out, part)
	}
	return out
}

// validateThrottle enforces the rules in specs/018 data-model.md (V1-V7).
//
// Only ENABLED surfaces are checked: refusing to start over a value nobody will
// read would make turning a throttle off harder than leaving it on, which is the
// opposite of what a kill switch is for.
func validateThrottle(t ThrottleConfig, errs *[]error) {
	if !t.Enabled {
		return
	}

	for _, s := range t.ratePolicies() {
		if !s.policy.Enabled {
			continue
		}
		// A bucket that never refills spends its burst and locks the client out
		// until the process restarts.
		if s.policy.Rate <= 0 {
			*errs = append(*errs, fmt.Errorf(
				"%s_RATE must be positive when %s_ENABLED is true, got %g",
				s.name, s.name, s.policy.Rate))
		}
		// x/time/rate grants only when n <= burst, so a burst of zero refuses
		// every request forever regardless of the allowance.
		if s.policy.Burst < 1 {
			*errs = append(*errs, fmt.Errorf(
				"%s_BURST must be at least 1, got %d — a burst of zero refuses every request forever",
				s.name, s.policy.Burst))
		}
	}

	if t.Resend.Enabled {
		if t.Resend.Window <= 0 {
			*errs = append(*errs, fmt.Errorf(
				"RATE_LIMIT_RESEND_WINDOW must be positive when RATE_LIMIT_RESEND_ENABLED is true, got %s",
				t.Resend.Window))
		}
		if t.Resend.Burst < 1 {
			*errs = append(*errs, fmt.Errorf(
				"RATE_LIMIT_RESEND_BURST must be at least 1, got %d", t.Resend.Burst))
		}
	}

	if t.Lockout.Enabled {
		// A threshold of zero locks every account on its first attempt,
		// including a correct one, because the count is checked before the
		// password is.
		if t.Lockout.Threshold < 1 {
			*errs = append(*errs, fmt.Errorf(
				"AUTH_LOCKOUT_THRESHOLD must be at least 1, got %d — zero locks every account on its first attempt",
				t.Lockout.Threshold))
		}
		// A non-positive window means a lock that expires the instant it is
		// taken, which is a lockout that never locks anything.
		if t.Lockout.Window <= 0 {
			*errs = append(*errs, fmt.Errorf(
				"AUTH_LOCKOUT_WINDOW must be positive when AUTH_LOCKOUT_ENABLED is true, got %s — a zero window never locks anyone out",
				t.Lockout.Window))
		}
	}

	if t.StatusStream.Enabled && t.StatusStream.MaxConns < 1 {
		*errs = append(*errs, fmt.Errorf(
			"RATE_LIMIT_STATUS_STREAM_MAX_CONNS must be at least 1, got %d — a ceiling of zero accepts no stream at all",
			t.StatusStream.MaxConns))
	}

	if t.LeaderboardStream.Enabled && t.LeaderboardStream.MaxConns < 1 {
		*errs = append(*errs, fmt.Errorf(
			"RATE_LIMIT_LEADERBOARD_STREAM_MAX_CONNS must be at least 1, got %d — a ceiling of zero accepts no stream at all",
			t.LeaderboardStream.MaxConns))
	}

	if t.IdleTTL <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"RATE_LIMIT_IDLE_TTL must be positive, got %s", t.IdleTTL))
		return
	}

	// One retention serves every surface, so it must clear the LONGEST window
	// among them. Shorter, and an exhausted key is evicted before it refills and
	// comes back with a full bucket — the limit appears to work while enforcing
	// nothing, which is the one failure mode none of the checks above can see.
	//
	// The message names the retention that would work, because the operator
	// hitting this is usually raising a burst deliberately (FR-015a).
	longest, worst := time.Duration(0), ""
	for _, s := range t.ratePolicies() {
		if !s.policy.Enabled || s.policy.Rate <= 0 || s.policy.Burst < 1 {
			continue
		}
		if w := s.policy.RefillWindow(); w > longest {
			longest, worst = w, s.name
		}
	}
	if t.Resend.Enabled && t.Resend.Window > longest {
		longest, worst = t.Resend.Window, "RATE_LIMIT_RESEND"
	}
	if longest > 0 && t.IdleTTL <= longest {
		*errs = append(*errs, fmt.Errorf(
			"RATE_LIMIT_IDLE_TTL (%s) must exceed the longest window it retains, "+
				"which is %s's %s — set RATE_LIMIT_IDLE_TTL above %s",
			t.IdleTTL, worst, longest.Round(time.Millisecond), longest.Round(time.Second)))
	}
}
