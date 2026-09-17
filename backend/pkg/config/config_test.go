package config_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/manjo/ticketing/backend/pkg/config"
)

func setRequired(t *testing.T) {
	t.Helper()
	t.Setenv("DATABASE_URL", "postgres://u:p@localhost:5433/ticketing")
	t.Setenv("JWT_SECRET", "a-secret-at-least-32-bytes-long!!")
	// The gateway address and the callback token are required with no default
	// (FR-026), so every test that expects a successful load must supply them.
	t.Setenv("PG_BASE_URL", "http://localhost:10327")
	t.Setenv("PG_CALLBACK_TOKEN", "a-callback-token")
}

func TestLoadReadsRequiredValues(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "postgres://u:p@localhost:5433/ticketing", cfg.DatabaseURL)
	assert.Equal(t, "a-secret-at-least-32-bytes-long!!", cfg.JWTSecret)
	assert.Equal(t, "http://localhost:10327", cfg.PGBaseURL)
	assert.Equal(t, "a-callback-token", cfg.PGCallbackToken)
}

func TestLoadFailsWhenRequiredValueIsMissing(t *testing.T) {
	setRequired(t)
	t.Setenv("DATABASE_URL", "")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "DATABASE_URL")
}

// US4 / FR-026. Absent means refuse to start, naming what is missing — not fall
// back to a compiled-in hostname, of which there are now none.
func TestLoadRefusesWithoutGatewayAddress(t *testing.T) {
	setRequired(t)
	t.Setenv("PG_BASE_URL", "")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "PG_BASE_URL")
}

func TestLoadRefusesWithoutCallbackToken(t *testing.T) {
	setRequired(t)
	t.Setenv("PG_CALLBACK_TOKEN", "")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "PG_CALLBACK_TOKEN")
}

// FR-027. Present but unusable must also stop the deployment: configuration is
// read once at startup, so there is no last-known-good to fall back to and the
// only alternative to refusing here is failing on the first guest's checkout.
func TestLoadRefusesUnusableGatewayAddress(t *testing.T) {
	for _, tc := range []struct {
		name  string
		value string
	}{
		{"not a url at all", "not a url"},
		{"no scheme", "localhost:10327"},
		{"wrong scheme", "ftp://gateway.example"},
		{"no host", "http://"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setRequired(t)
			t.Setenv("PG_BASE_URL", tc.value)

			_, err := config.Load()

			require.Error(t, err)
			assert.Contains(t, err.Error(), "PG_BASE_URL")
		})
	}
}

// Every problem is reported at once rather than one per restart — an operator
// fixing a bad deploy should not have to discover the faults serially.
func TestLoadReportsEveryProblemTogether(t *testing.T) {
	setRequired(t)
	t.Setenv("PG_BASE_URL", "")
	t.Setenv("PG_CALLBACK_TOKEN", "")
	t.Setenv("DATABASE_URL", "")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "PG_BASE_URL")
	assert.Contains(t, err.Error(), "PG_CALLBACK_TOKEN")
	assert.Contains(t, err.Error(), "DATABASE_URL")
}

func TestLoadAppliesDefaults(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "8080", cfg.AppPort)
	assert.Equal(t, 12*time.Hour, cfg.JWTTTL)
	// A throttled public surface has a usable default: a positive rate and a
	// burst at least as large, so one press is never refused.
	//
	// This used to assert on TicketLookup, which was removed with the public
	// ticket route (FR-140). Availability is the same shape and still exists.
	assert.Positive(t, cfg.Throttle.Availability.Rate)
	assert.GreaterOrEqual(t, float64(cfg.Throttle.Availability.Burst), cfg.Throttle.Availability.Rate)
	assert.Equal(t, 30*time.Second, cfg.PaymentSweepInterval)
	assert.Equal(t, time.Hour, cfg.BookingHold)
	// No longer the deadline — the fallback basis and the expectation (FR-009b/d).
	assert.Equal(t, 15*time.Minute, cfg.PaymentWindow)
	// The credential pair is optional: the gateway checks presence, not privilege.
	assert.Empty(t, cfg.PGServerKey)
	assert.Empty(t, cfg.PGClientKey)
}

// FR-030. The QR_REFRESH_AFTER < PAYMENT_WINDOW < PAYMENT_EXPIRY ordering is
// gone, not loosened. A window longer than the retired PAYMENT_EXPIRY default
// must now load cleanly — if it still fails, a check is comparing values that no
// longer carry their old meaning.
func TestLoadNoLongerEnforcesTheRetiredTimingOrder(t *testing.T) {
	setRequired(t)
	t.Setenv("PAYMENT_WINDOW", "45m")
	t.Setenv("PAYMENT_EXPIRY", "15m")   // retired; must be ignored entirely
	t.Setenv("QR_REFRESH_AFTER", "40m") // retired; must be ignored entirely

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, 45*time.Minute, cfg.PaymentWindow)
}

func TestLoadRejectsNonPositiveBookingHold(t *testing.T) {
	setRequired(t)
	t.Setenv("BOOKING_HOLD", "0s")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "BOOKING_HOLD")
}

func TestLoadRejectsNonPositivePaymentWindow(t *testing.T) {
	setRequired(t)
	t.Setenv("PAYMENT_WINDOW", "0s")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "PAYMENT_WINDOW")
}

func TestBookingTimersOverridableFromEnv(t *testing.T) {
	setRequired(t)
	t.Setenv("BOOKING_HOLD", "3m")
	t.Setenv("PAYMENT_WINDOW", "10m")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, 3*time.Minute, cfg.BookingHold)
	assert.Equal(t, 10*time.Minute, cfg.PaymentWindow)
}

func TestLoadOverridesDefaultsFromEnv(t *testing.T) {
	setRequired(t)
	t.Setenv("APP_PORT", "9090")
	t.Setenv("JWT_TTL", "30m")
	t.Setenv("RATE_LIMIT_AVAILABILITY_RATE", "2")
	t.Setenv("RATE_LIMIT_AVAILABILITY_BURST", "7")
	t.Setenv("SMTP_PORT", "2525")
	t.Setenv("PAYMENT_SWEEP_INTERVAL", "10s")
	t.Setenv("PG_SERVER_KEY", "server-key")
	t.Setenv("PG_CLIENT_KEY", "client-key")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "9090", cfg.AppPort)
	assert.Equal(t, 30*time.Minute, cfg.JWTTTL)
	assert.InDelta(t, 2.0, cfg.Throttle.Availability.Rate, 0.001)
	assert.Equal(t, 7, cfg.Throttle.Availability.Burst)
	assert.Equal(t, 2525, cfg.SMTPPort)
	assert.Equal(t, 10*time.Second, cfg.PaymentSweepInterval)
	assert.Equal(t, "server-key", cfg.PGServerKey)
	assert.Equal(t, "client-key", cfg.PGClientKey)
}

func TestLoadRejectsNonPositiveSweepInterval(t *testing.T) {
	setRequired(t)
	t.Setenv("PAYMENT_SWEEP_INTERVAL", "0s")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "PAYMENT_SWEEP_INTERVAL")
}

func TestUploadSweepDefaults(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, 15*time.Minute, cfg.UploadSweepInterval)
	assert.Equal(t, 24*time.Hour, cfg.UploadOrphanAge)
	assert.Equal(t, time.Hour, cfg.SessionSweepInterval)
}

func TestLoadRejectsAnOrphanAgeShorterThanTheUploadCredential(t *testing.T) {
	// The dangerous setting is a positive-but-tiny one, not an absent one: it
	// passes a `> 0` check and then deletes upload rows whose objects are still
	// being uploaded, or whose form is still open.
	setRequired(t)
	t.Setenv("UPLOAD_ORPHAN_AGE", "5m")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "UPLOAD_ORPHAN_AGE")
}

func TestLoadRejectsNonPositiveUploadSweepInterval(t *testing.T) {
	setRequired(t)
	t.Setenv("UPLOAD_SWEEP_INTERVAL", "0s")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "UPLOAD_SWEEP_INTERVAL")
}

func TestLoadRejectsNonPositiveSessionSweepInterval(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_SWEEP_INTERVAL", "0s")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SESSION_SWEEP_INTERVAL")
}

func TestObservabilityDefaults(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "ticketing-api", cfg.ServiceName)
	assert.Equal(t, "local", cfg.Environment)
	assert.True(t, cfg.MetricsEnabled, "metrics are cheap and on by default")
	assert.Empty(t, cfg.OTLPEndpoint, "trace export stays off until a collector is configured")
	assert.InDelta(t, 1.0, cfg.TraceSampleRatio, 0.001)
}

func TestObservabilityCanBeConfigured(t *testing.T) {
	setRequired(t)
	t.Setenv("OTEL_SERVICE_NAME", "ticketing-api-staging")
	t.Setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "alloy:4317")
	t.Setenv("OTEL_TRACES_SAMPLER_ARG", "0.25")
	t.Setenv("ENVIRONMENT", "staging")
	t.Setenv("SERVICE_VERSION", "1.4.2")
	t.Setenv("METRICS_ENABLED", "false")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "ticketing-api-staging", cfg.ServiceName)
	assert.Equal(t, "alloy:4317", cfg.OTLPEndpoint)
	assert.InDelta(t, 0.25, cfg.TraceSampleRatio, 0.001)
	assert.Equal(t, "staging", cfg.Environment)
	assert.Equal(t, "1.4.2", cfg.ServiceVersion)
	assert.False(t, cfg.MetricsEnabled)
}

func TestLoadRejectsMalformedDuration(t *testing.T) {
	setRequired(t)
	t.Setenv("JWT_TTL", "not-a-duration")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "JWT_TTL")
}

func TestLoadRejectsMalformedInt(t *testing.T) {
	setRequired(t)
	t.Setenv("SMTP_PORT", "abc")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SMTP_PORT")
}

// Spec 016 FR-035: branding is platform-wide configuration. Every key defaults,
// so an operator who sets none of them still gets correctly branded documents —
// the same stance the SMTP block takes, and the reason delivery is not part of
// the deploy critical path.
func TestLoadDefaultsEveryBrandingValue(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "JIVE", cfg.BrandSiteName)
	assert.Equal(t, "https://www.jive-promotion.com/", cfg.BrandSiteURL)
	assert.Equal(t, "help@manjo.co.id", cfg.BrandSupportEmail)
	assert.Equal(t, "PT Manjo Teknologi Indonesia", cfg.BrandLegalEntity)
	assert.Equal(t, "Powered By Manjo", cfg.BrandAttribution)
	// BrandLogoPath is an OVERRIDE, so its default is empty. That no longer
	// means no logo: since spec 016 the mark is compiled into the binary
	// (assets.go), and an empty path selects the embedded asset rather than the
	// text wordmark. The wordmark is now only the unreadable-asset failure path.
	assert.Empty(t, cfg.BrandLogoPath)
}

func TestLoadOverridesBrandingFromEnvironment(t *testing.T) {
	setRequired(t)
	t.Setenv("BRAND_SITE_NAME", "OTHEREXPO")
	t.Setenv("BRAND_SUPPORT_EMAIL", "support@example.test")
	t.Setenv("BRAND_LOGO_PATH", "/srv/assets/logo.png")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "OTHEREXPO", cfg.BrandSiteName)
	assert.Equal(t, "support@example.test", cfg.BrandSupportEmail)
	assert.Equal(t, "/srv/assets/logo.png", cfg.BrandLogoPath)
	// Untouched keys keep their defaults rather than collapsing to empty.
	assert.Equal(t, "Powered By Manjo", cfg.BrandAttribution)
}

/*
The leaderboard's Redis is a SEPARATE database (spec 027).

The two stores have opposite disposability, and one operation proves it: every
entry in the read cache can be recomputed from Postgres on the next request, so
flushing db0 costs latency and nothing else. The ranking's sorted sets are
materialised once per window and then moved incrementally by each award, so
flushing them drops every increment since — the totals come back WRONG rather
than slow, and nothing reports it.

Sharing one database would therefore make the operational move that is safe for
the cache silently corrupt the leaderboard.
*/
func TestTheRankingDefaultsToItsOwnDatabase(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "redis://localhost:6379/0", cfg.RedisURL)
	assert.Equal(t, "redis://localhost:6379/1", cfg.RedisRankingURL)
	assert.NotEqual(t, cfg.RedisURL, cfg.RedisRankingURL)
}

// Refused, not warned about. A shared database is the exact failure this split
// exists to prevent, and it is the one nobody would attribute to a config typo.
func TestLoadRefusesToPutTheRankingInTheCacheDatabase(t *testing.T) {
	setRequired(t)
	t.Setenv("REDIS_URL", "redis://localhost:6379/0")
	t.Setenv("REDIS_RANKING_URL", "redis://localhost:6379/0")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "REDIS_RANKING_URL must not equal REDIS_URL")
}

// A different host is separation too — the guard is about them being the SAME
// store, not about the database number.
func TestTheRankingMayLiveOnAnotherServerEntirely(t *testing.T) {
	setRequired(t)
	t.Setenv("REDIS_RANKING_URL", "redis://ranking.internal:6379/0")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "redis://ranking.internal:6379/0", cfg.RedisRankingURL)
}

/*
───────────────────────────────────────────────────────────────────────────────
APP_TIMEZONE IS RESOLVED AT STARTUP, NOT AT FIRST USE.

The zone was hardcoded in `internal/points` and `internal/notification` until
2026-09-10, each carrying the same objection to configuring it: a wrong value
"would silently shift a boundary rather than fail loudly". Making it
configuration is only safe while that stays untrue, and this is what keeps it
untrue.

The failure it prevents has no symptom anyone would attribute to configuration:
`Asia/Jakata` is seven characters from correct, and a deployment carrying it
would reset award periods on the wrong day and print the wrong date on every
receipt, indefinitely, with nothing in a log to say why.
───────────────────────────────────────────────────────────────────────────────
*/
func TestLoadDefaultsTheTimezoneToJakarta(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "Asia/Jakarta", cfg.AppTimezone)
}

func TestLoadAcceptsAnotherKnownZone(t *testing.T) {
	setRequired(t)
	t.Setenv("APP_TIMEZONE", "Asia/Makassar")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, "Asia/Makassar", cfg.AppTimezone)
}

func TestLoadRefusesAnUnknownTimezone(t *testing.T) {
	setRequired(t)
	t.Setenv("APP_TIMEZONE", "Asia/Jakata")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "APP_TIMEZONE",
		"the refusal must name the variable an operator has to fix")
}

// Spec 029 research R3: identification is optional, a weak key is not.
func TestVisitorSurfaceIsOffWhenTheSecretIsUnset(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.False(t, cfg.VisitorSurfaceEnabled())
}

func TestLoadRefusesAVisitorSecretTooShortToSign(t *testing.T) {
	setRequired(t)
	t.Setenv("VISITOR_TOKEN_SECRET", "short")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "VISITOR_TOKEN_SECRET")
}

func TestLoadAcceptsAVisitorSecretOfUsableLength(t *testing.T) {
	setRequired(t)
	t.Setenv("VISITOR_TOKEN_SECRET", "0123456789abcdef0123456789abcdef")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.True(t, cfg.VisitorSurfaceEnabled())
	assert.Equal(t, "0123456789abcdef0123456789abcdef", cfg.VisitorTokenSecret)
}
