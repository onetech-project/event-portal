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
	// 15 MINUTES, and short on purpose: JWT_TTL is the STATELESS token's
	// lifetime, which is the only bound on the window in which a revoked staff
	// member keeps API access (constitution 10.0.0).
	//
	// It was 12h while the same name set the SESSION's lifetime with refresh
	// off — a name that described no JWT at all. That job belongs to SESSION_TTL
	// now, so an unconfigured deployment's non-sliding session lasts 168h rather
	// than 12h; the assertion below is the other half of that change.
	assert.Equal(t, 15*time.Minute, cfg.JWTTTL)
	assert.Equal(t, 168*time.Hour, cfg.SessionTTL)
	assert.False(t, cfg.SessionRefreshEnabled)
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

// --- Staff session refresh (spec 030) ---------------------------------------
//
// Four settings, Better Auth's model. The switch is OFF unless configured and
// the other three carry real defaults, so these cover what an unconfigured
// deployment gets, what each refusal says, and the two values that LOOK wrong
// and are not: an update age of zero, and a stateless token outliving its
// session.

func TestRenewalIsOffWithBetterAuthsDefaultsWhenNothingIsConfigured(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.False(t, cfg.SessionRefreshEnabled)
	// Real defaults rather than a zero standing for "unset": a deployment that
	// turns refresh on and tunes nothing gets a week, refreshed once a day.
	assert.Equal(t, 168*time.Hour, cfg.SessionTTL)
	assert.Equal(t, 24*time.Hour, cfg.SessionUpdateAge)
	assert.Equal(t, 15*time.Minute, cfg.JWTTTL)
}

func TestRenewalReadsAllFourSettings(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_REFRESH_ENABLED", "true")
	t.Setenv("SESSION_TTL", "72h")
	t.Setenv("SESSION_UPDATE_AGE", "1h")
	t.Setenv("JWT_TTL", "5m")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.True(t, cfg.SessionRefreshEnabled)
	assert.Equal(t, 72*time.Hour, cfg.SessionTTL)
	assert.Equal(t, time.Hour, cfg.SessionUpdateAge)
	assert.Equal(t, 5*time.Minute, cfg.JWTTTL)
}

// A Go duration has no day unit, so "7d" — the obvious way to write a week — is
// refused by the loader with the format message. It is the first thing anyone
// types, which is why the OTHER messages say 168h out loud.
func TestRenewalRefusesADurationWithADayUnit(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_REFRESH_ENABLED", "true")
	t.Setenv("SESSION_TTL", "7d")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SESSION_TTL")
	assert.Contains(t, err.Error(), "7d")
	// ONE message, not two. A malformed value falls back to a valid default, so
	// no range check fires on it — a "must be positive, got 0s" here would
	// describe the fallback and send the operator looking for a zero they never
	// wrote.
	assert.NotContains(t, err.Error(), "must be positive")
}

func TestRenewalRefusesAZeroSessionLifetimeWhileOn(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_REFRESH_ENABLED", "true")
	t.Setenv("SESSION_TTL", "0s")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SESSION_TTL must be positive")
	assert.Contains(t, err.Error(), "168h")
}

// Negative is meaningless rather than merely unused, so it is refused whether
// or not refresh is on.
func TestRenewalRefusesANegativeUpdateAge(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_UPDATE_AGE", "-1h")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SESSION_UPDATE_AGE must not be negative")
	assert.Contains(t, err.Error(), "0s")
}

// ZERO IS A CHOICE, NOT AN ABSENCE. Better Auth's `updateAge: 0` refreshes on
// every request, and the acceptance rig depends on it: a scenario cannot watch
// a session slide if it has to wait out a day first.
func TestAZeroUpdateAgeIsAccepted(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_REFRESH_ENABLED", "true")
	t.Setenv("SESSION_UPDATE_AGE", "0s")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, time.Duration(0), cfg.SessionUpdateAge)
}

// An update age past the lifetime is a session that expires before it could
// ever be refreshed — the feature on and inert.
func TestRenewalRefusesAnUpdateAgeExceedingTheLifetime(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_REFRESH_ENABLED", "true")
	t.Setenv("SESSION_TTL", "24h")
	t.Setenv("SESSION_UPDATE_AGE", "48h")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SESSION_UPDATE_AGE")
	// Both values named, because the mistake is the RELATION between them and a
	// message naming one leaves the operator comparing it against a number they
	// have to go and look up.
	assert.Contains(t, err.Error(), "48h")
	assert.Contains(t, err.Error(), "24h")
}

// Checked whatever the refresh switch says: the stateless token is minted
// either way, and its lifetime is the only bound on the window in which a
// revoked staff member keeps API access.
func TestAZeroStatelessTokenLifetimeIsRefused(t *testing.T) {
	setRequired(t)
	t.Setenv("JWT_TTL", "0s")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "JWT_TTL must be positive")
	assert.Contains(t, err.Error(), "15m")
}

// THE AMENDMENT ADMITS THIS. A stateless token outliving its own session is
// precisely what constitution 10.0.0 allows, so refusing it here would refuse
// the feature. The exposure is documented where the setting lives instead.
func TestAStatelessTokenLongerThanTheSessionIsAccepted(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_REFRESH_ENABLED", "true")
	t.Setenv("SESSION_TTL", "1h")
	// Kept under the lifetime, so the only unusual thing here is the one being
	// asserted: a token that outlives the session it was minted against.
	t.Setenv("SESSION_UPDATE_AGE", "5m")
	t.Setenv("JWT_TTL", "24h")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, 24*time.Hour, cfg.JWTTTL)
}

// With refresh off the lifetime and the update age govern nothing, so a value
// that would be refused with it on is accepted: an operator experimenting
// should not be blocked by a rule about a feature they have not enabled.
func TestTheLifetimeRulesDoNotApplyWhileRenewalIsOff(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_TTL", "1m")
	t.Setenv("SESSION_UPDATE_AGE", "24h")

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.False(t, cfg.SessionRefreshEnabled)
	assert.Equal(t, time.Minute, cfg.SessionTTL)
}

// Load reports EVERY problem in one pass. An operator fixing a bad switch
// should not have to restart to discover the lifetime is wrong too.
func TestRenewalReportsItsProblemsAlongsideEveryOther(t *testing.T) {
	setRequired(t)
	t.Setenv("SESSION_REFRESH_ENABLED", "maybe")
	t.Setenv("SESSION_TTL", "abc")
	t.Setenv("SESSION_UPDATE_AGE", "-5m")
	t.Setenv("JWT_TTL", "0s")
	t.Setenv("SESSION_SWEEP_INTERVAL", "0s")

	_, err := config.Load()

	require.Error(t, err)
	assert.Contains(t, err.Error(), "SESSION_REFRESH_ENABLED")
	assert.Contains(t, err.Error(), "SESSION_TTL")
	assert.Contains(t, err.Error(), "SESSION_UPDATE_AGE")
	assert.Contains(t, err.Error(), "JWT_TTL")
	assert.Contains(t, err.Error(), "SESSION_SWEEP_INTERVAL")
}

// Spec 032 FR-010: a signed brand link lives OBJECTSTORE_BRAND_LINK_TTL and is
// reused for OBJECTSTORE_BRAND_LINK_REUSE, so every link handed out keeps at least
// the difference. The defaults are the clarified 7 days and 6 days.
func TestLoadDefaultsTheBrandLinkLifetimes(t *testing.T) {
	setRequired(t)

	cfg, err := config.Load()

	require.NoError(t, err)
	assert.Equal(t, 168*time.Hour, cfg.ObjectStoreBrandLinkTTL)
	assert.Equal(t, 144*time.Hour, cfg.ObjectStoreBrandLinkReuse)
}

// A reuse window that is not shorter than the lifetime would hand out links with
// no life left, and a lifetime past 7 days is one no store will sign — minio-go
// refuses it at request time, on a guest's page. Both are refused at startup.
func TestLoadRefusesUnusableBrandLinkLifetimes(t *testing.T) {
	cases := map[string]struct{ ttl, reuse string }{
		"reuse equals lifetime":  {"168h", "168h"},
		"reuse beyond lifetime":  {"24h", "48h"},
		"reuse zero":             {"168h", "0s"},
		"reuse negative":         {"168h", "-1h"},
		"lifetime beyond 7 days": {"169h", "144h"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			setRequired(t)
			t.Setenv("OBJECTSTORE_BRAND_LINK_TTL", tc.ttl)
			t.Setenv("OBJECTSTORE_BRAND_LINK_REUSE", tc.reuse)

			_, err := config.Load()

			require.Error(t, err)
			assert.Contains(t, err.Error(), "OBJECTSTORE_BRAND_LINK")
		})
	}
}

// Spec 032 research R1: a signature covers the host, so the browser-facing base
// is what every signed GET is made for. It must be a bare origin — minio-go's
// endpoint takes no path — but a trailing slash is accepted because New has
// always trimmed it, and refusing a value that worked yesterday would take down
// a deployment on the strength of a cosmetic character.
func TestLoadValidatesTheBrowserFacingStoreAddress(t *testing.T) {
	accepted := []string{
		"",
		"http://localhost:9100",
		"https://storage-hwc-api.manjo.co.id",
		"https://storage-hwc-api.manjo.co.id/",
	}
	for _, v := range accepted {
		t.Run("accepts "+v, func(t *testing.T) {
			setRequired(t)
			t.Setenv("OBJECTSTORE_PUBLIC_BASE_URL", v)

			_, err := config.Load()

			require.NoError(t, err)
		})
	}

	refused := []string{
		"https://storage-hwc-api.manjo.co.id/uat-jive",
		"https://storage-hwc-api.manjo.co.id/?x=1",
		"https://storage-hwc-api.manjo.co.id/#frag",
		"ftp://storage-hwc-api.manjo.co.id",
		"storage-hwc-api.manjo.co.id",
	}
	for _, v := range refused {
		t.Run("refuses "+v, func(t *testing.T) {
			setRequired(t)
			t.Setenv("OBJECTSTORE_PUBLIC_BASE_URL", v)

			_, err := config.Load()

			require.Error(t, err)
			assert.Contains(t, err.Error(), "OBJECTSTORE_PUBLIC_BASE_URL")
		})
	}
}

// The address is only meaningful when the store is on; a leftover value on a
// deployment that switched the store off must not stop it starting.
func TestLoadIgnoresTheStoreAddressWhenTheStoreIsOff(t *testing.T) {
	setRequired(t)
	t.Setenv("OBJECTSTORE_ENABLED", "false")
	t.Setenv("OBJECTSTORE_PUBLIC_BASE_URL", "https://example.test/a/path")

	_, err := config.Load()

	require.NoError(t, err)
}
