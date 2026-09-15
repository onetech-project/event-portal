// Package timezone resolves the ONE zone this application computes calendar
// boundaries and renders human-facing times in.
//
// It is a shared, non-domain utility and therefore lives under pkg/
// (Constitution Principle I). Two domains need it and Principle II forbids one
// importing the other, so this is where the value has to live — `points`
// computes an award period's boundary in it, `notification` prints every date
// on a receipt and an e-ticket in it.
//
// ─────────────────────────────────────────────────────────────────────────────
// # THIS IS NOT `time.Local`, AND MUST NEVER BECOME IT
//
// The runtime image sets no `TZ`, so `time.Local` is UTC in production and
// whatever the developer's machine says locally. pgx scans `timestamptz` into
// `time.Local` — TimestamptzCodec's ScanLocation is nil, so the binary path
// builds values with `time.Unix()` — which means formatting a scanned value
// WITHOUT converting produces host-dependent output. For a calendar date it
// produces a WRONG date: a ticket admitting at 06:00 WIB is 23:00Z the previous
// day, so an unconverted receipt tells a Day 2 holder they admit on Day 1.
//
// That divergence is a FEATURE. It is what makes a missing conversion fail
// visibly rather than pass locally and misstate a document in production. So
// `TZ` is deliberately NOT set on the api container, and setting it there would
// remove the signal rather than add safety.
// ─────────────────────────────────────────────────────────────────────────────
//
// # Storage is unaffected by any of this
//
// Every instant is a `timestamptz`, which PostgreSQL stores as UTC regardless
// of any session or process zone. This value decides how an instant is
// PRESENTED and which calendar day a boundary falls on — never what is written.
package timezone

import (
	"fmt"
	"os"
	"sync"
	"time"
)

// EnvVar names the deployment's zone. Read here and validated by pkg/config at
// startup, so a name this cannot load stops the process instead of silently
// shifting every award boundary and every printed date.
const EnvVar = "APP_TIMEZONE"

// DefaultName is where this product operates. A default rather than a required
// value: every deployment so far is Indonesian, and an operator who has not
// thought about zones should get the right answer rather than a startup error.
const DefaultName = "Asia/Jakarta"

// Resolve loads a zone by name, or explains why it could not.
//
// Exported so pkg/config can validate the configured value during Load() —
// which is what turns a typo into a refusal to start rather than a boundary
// that silently moved. An empty name means the default.
func Resolve(name string) (*time.Location, error) {
	if name == "" {
		name = DefaultName
	}
	loc, err := time.LoadLocation(name)
	if err != nil {
		return nil, fmt.Errorf("%s=%q is not a known IANA zone: %w", EnvVar, name, err)
	}
	return loc, nil
}

// Current is the configured zone, resolved once for the life of the process.
//
// A `sync.OnceValue` over the environment rather than a package-level variable
// something sets at startup: a settable global is racy under `go test` and
// gives every caller a way to be wrong about when it was assigned. Nothing here
// can be reassigned, so there is no ordering to get right.
var Current = sync.OnceValue(func() *time.Location {
	if loc, err := Resolve(os.Getenv(EnvVar)); err == nil {
		return loc
	}

	// UNREACHABLE WHEN config.Load() HAS RUN. It resolves this same variable and
	// refuses to start on a name that will not load, so any name that reaches
	// here is the default.
	//
	// The fallback exists so the DELIVERY path cannot fail on an image without
	// tzdata: the runtime image ships it today, but nothing pins that, and a
	// switch to a true scratch base would otherwise turn a missing zone database
	// into an undeliverable email. Indonesia has not observed DST since 1964 and
	// WIB has been a fixed +07:00 throughout, so this renders identically to the
	// loaded zone for every date this system will ever print.
	return time.FixedZone("WIB", 7*60*60)
})

// In converts an instant to the configured zone.
//
// Every formatter and every boundary calculation goes through this or through
// Current(); none may call Format on a raw scanned value.
func In(t time.Time) time.Time { return t.In(Current()) }
