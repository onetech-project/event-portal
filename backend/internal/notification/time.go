package notification

import (
	"time"

	"github.com/manjo/ticketing/backend/pkg/timezone"
)

// inJakarta converts an instant to the display zone for every surface: the
// email body, the receipt, and the e-tickets (spec 016 FR-020a, FR-024b).
//
// ─────────────────────────────────────────────────────────────────────────────
// THE ZONE MOVED TO pkg/timezone AND BECAME CONFIGURATION (2026-09-10).
//
// It was hardcoded here, and identically in `internal/points/period.go`, each
// carrying a note saying a wrong value would silently misstate a document
// rather than fail loudly. That property is KEPT and strengthened: the name now
// comes from APP_TIMEZONE (default Asia/Jakarta) and `config.Load()` refuses to
// start on a name it cannot resolve — so a typo is a startup failure rather
// than a boundary that quietly moved.
//
// Extracted rather than copied a third time, which `period.go`'s own comment
// asked for. Principle II forbids `notification` importing `points`, so a
// shared value between two domains has to live under pkg/.
//
// CONVERSION IS STILL NOT OPTIONAL DECORATION. pgx scans `timestamptz` into
// `time.Local`, which is UTC in production and the developer's zone locally, so
// formatting without converting produces host-dependent output — and for a
// calendar date, a WRONG date. See pkg/timezone for why TZ is deliberately not
// set on the container.
// ─────────────────────────────────────────────────────────────────────────────
func inJakarta(t time.Time) time.Time { return timezone.In(t) }
