// Package config loads all runtime configuration from environment variables. It is
// a shared, non-domain utility and therefore lives under pkg/ (Constitution
// Principle I).
package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/manjo/ticketing/backend/pkg/timezone"
	"github.com/manjo/ticketing/backend/pkg/weblink"
)

// Config holds every setting the API needs. Values are read once at startup so a
// misconfigured deployment fails fast rather than at first request.
type Config struct {
	AppPort     string
	AppBaseURL  string
	FrontendURL string

	DatabaseURL string

	// AppTimezone is the IANA name every calendar boundary is computed in and
	// every human-facing time is rendered in — an award period's reset, a
	// receipt's date, an e-ticket's admission window.
	//
	// It is NOT the process zone. `TZ` is deliberately left unset on the
	// container so `time.Local` stays UTC in production: pgx scans `timestamptz`
	// into `time.Local`, and that divergence is what makes a MISSING conversion
	// fail visibly instead of passing locally and misstating a document in
	// production. See pkg/timezone.
	//
	// Validated below rather than merely read. The value was hardcoded in two
	// domains until 2026-09-10, each noting that a wrong zone "would silently
	// shift a boundary rather than fail loudly" — refusing to start on a name
	// that will not resolve is what keeps that true now it is configuration.
	AppTimezone string

	JWTSecret string
	// JWTTTL is how long a STATELESS BEARER TOKEN lasts (spec 030 US4).
	//
	// IT IS A REVOCATION WINDOW, NOT A CONVENIENCE. Such a token is accepted on
	// its signature and expiry alone, with no session lookup, so a revoked,
	// deactivated or signed-out staff member keeps API access until it expires.
	// Constitution 10.0.0 admits that exposure on condition this bound exists,
	// is short, and is configuration — lowering it is the only way to shorten
	// the window. The console is unaffected: it presents the cookie, which is
	// refused on the very next request.
	//
	// IT USED TO MEAN SOMETHING ELSE. Until the rename it set the SESSION's
	// lifetime while refresh was off, and named no JWT at all — a leftover from
	// before spec 030, when sign-in minted one. That job belongs to SessionTTL
	// now, and this name finally describes what it does.
	JWTTTL time.Duration

	// SessionRefreshEnabled decides whether a staff session SLIDES: whether
	// using it pushes its end forward (spec 030, Better Auth's model).
	//
	// OFF unless configured, so a deployment that sets nothing behaves exactly as
	// it did before this existed: a session lasts SessionTTL from sign-in and
	// never moves. Turning it on is a deliberate act, and so is turning it off
	// again — after which existing sessions simply stop being extended and run
	// out.
	SessionRefreshEnabled bool
	// SessionTTL is how long a session lasts. ONE VALUE FOR BOTH MODES, and
	// which end it is counted from is what the switch above decides:
	//
	//   refresh ON  — from its LAST USE, pushed forward as it is used. Better
	//                 Auth's `session.expiresIn`. A rolling window with no
	//                 absolute ceiling, so an account used once a week is never
	//                 asked for its password again; ending such a session is a
	//                 revocation, not a wait, which is the trade this model
	//                 makes and the reason US2 exists.
	//   refresh OFF — from SIGN-IN, and it never moves.
	//
	// There used to be a second setting for the off mode, called JWT_TTL, which
	// named no JWT and defaulted to 12h. Folding it away removed a name that
	// lied and a number nobody could find; the cost is that an unconfigured
	// deployment with refresh off now gets this default rather than 12 hours.
	SessionTTL time.Duration
	// SessionUpdateAge is the minimum interval between two writes of a session's
	// expiry. Better Auth's `session.updateAge`.
	//
	// ZERO IS LEGAL and means renew on every request, at the cost of a write per
	// request. It is an operator's explicit choice (FR-004) and the acceptance
	// rig's, so nothing here may read a zero as "unset".
	//
	// It governs nothing while refresh is off, because nothing is written then.
	SessionUpdateAge time.Duration

	// PGBaseURL is the payment gateway's address. Required, with no compiled-in
	// default and no environment selector (FR-026, FR-026a): the deployment says
	// where the gateway is, and nothing here invents one. Pointing it at a stub is
	// how the full purchase flow is exercised offline (FR-008a).
	PGBaseURL string
	// PGServerKey and PGClientKey travel in the session-open body as
	// ac.cr.{client_secret,client_id}. The gateway checks they are present, not
	// what they are, so they grant no privilege — but they must never reach a log,
	// an error message, or a guest-facing response (FR-029).
	PGServerKey string
	PGClientKey string
	// PGCallbackToken is the bearer token the gateway presents on the inbound
	// notification endpoint. This side issues it; a mismatch is the only case
	// where the callback answers non-200 (FR-012).
	PGCallbackToken string

	// PaymentSweepInterval is how often abandoned orders past their deadline are
	// expired and their quota returned. It bounds how stale quota can get when no
	// provider notification arrives.
	PaymentSweepInterval time.Duration

	// SessionSweepInterval is how often expired sessions are deleted. Slow on
	// purpose: an expired session already fails to resolve, so this reclaims
	// space and enforces nothing. Revocation does not wait for it — deactivating
	// a user deletes their sessions in the same transaction.
	SessionSweepInterval time.Duration

	// UploadSweepInterval is how often unclaimed upload rows and their objects
	// are reaped. Slower than the payment sweep on purpose: nothing is held
	// hostage by an orphan, so this is housekeeping rather than a correctness
	// deadline.
	UploadSweepInterval time.Duration

	// UploadOrphanAge is how long an upload row may stay unclaimed before the
	// sweeper treats it as abandoned. It must outlast the FORM, not the upload
	// credential — see points.Sweeper for why tuning it down to the credential
	// TTL deletes rows out from under cashiers still typing.
	UploadOrphanAge time.Duration

	// UploadScanInterval is how often landed objects are checked against their
	// declared type (spec 027 FR-156). Short, because an unverified object is
	// one nobody has confirmed is even an image — unlike the orphan sweep,
	// whose window is a retention policy.
	UploadScanInterval time.Duration

	// ObjectEventToken is the bearer token the object store presents on its
	// notification endpoint (FR-157). Optional, like the store itself: empty
	// means the endpoint refuses everything, which is the right answer for a
	// deployment that has no store to notify it.
	ObjectEventToken string

	// BookingHold is how long a booked order holds its seats before the guest
	// must start payment. Booking writes payment_expires_at = now()+BookingHold;
	// the same sweeper that expires unpaid payment windows reclaims lapsed holds.
	BookingHold time.Duration
	// PaymentWindow is no longer the payment deadline — the gateway returns that
	// and it is adopted verbatim (FR-009). Two uses survive: the fallback deadline
	// when no usable expiry came back (which also raises a signal, FR-009b), and
	// the expectation an adopted expiry is measured against so a materially
	// different one is noticed rather than silently accepted (FR-009d).
	PaymentWindow time.Duration

	SMTPHost     string
	SMTPPort     int
	SMTPUsername string
	SMTPPassword string
	SMTPFrom     string
	SMTPFromName string

	// Branding printed on the ticket email and both of its attachments (spec 016
	// FR-035). Platform-wide by design, NOT per-event: FR-036 forbids storing
	// branding against an event, so every order's documents carry these same
	// strings whichever event was bought.
	//
	// Every key has a working default, so the API starts and delivers correctly
	// with none of them set — the same stance the SMTP block above takes.
	BrandSiteName     string
	BrandSiteURL      string
	BrandSupportEmail string
	BrandLegalEntity  string
	BrandAttribution  string
	BrandCopyright    string
	// BrandLogoPath is an optional file embedded in the PDF header bands. Empty,
	// missing, or unreadable falls back to a text wordmark — a decorative asset
	// must never fail a delivery (spec 016 research R-005).
	BrandLogoPath string

	// Observability.
	ServiceName    string
	ServiceVersion string
	Environment    string
	// OTLPEndpoint is the collector's gRPC address. Empty disables trace export;
	// the service still runs and still propagates incoming trace context.
	OTLPEndpoint string
	// TraceSampleRatio is the head-sampling probability, 0..1.
	TraceSampleRatio float64
	// MetricsEnabled exposes GET /metrics for Prometheus to scrape.
	MetricsEnabled bool

	// Cache (Constitution Principle VII). Redis is a read cache in front of the
	// list endpoints and nothing else: it is a soft dependency, and the API must
	// start and serve with it absent.
	//
	// RedisURL empty is treated exactly like CacheEnabled=false — there is no
	// third state where caching is on but has nowhere to go.
	RedisURL string

	// RedisRankingURL is where the LEADERBOARD's sorted sets live, and it is a
	// separate database on purpose (spec 027).
	//
	// ─────────────────────────────────────────────────────────────────────────
	// THE TWO STORES HAVE OPPOSITE DISPOSABILITY, AND ONE FLUSH PROVES IT.
	//
	// Principle VII makes the read cache disposable: every entry in db0 can be
	// recomputed from Postgres on the next request, so `FLUSHDB` there costs
	// latency and nothing else. The ranking is NOT that. Its sorted sets are
	// materialised once per window and then moved incrementally by every award,
	// so flushing them mid-event drops the increments that have landed since —
	// the totals come back wrong rather than slow, and nothing says so.
	//
	// Sharing one database means the operational move that is SAFE for the
	// cache silently corrupts the leaderboard. Two databases make the blast
	// radius match the disposability.
	// ─────────────────────────────────────────────────────────────────────────
	RedisRankingURL string
	// CacheEnabled is the kill switch. False returns the system to direct
	// database reads on every request with no other behavioural difference.
	CacheEnabled bool
	// CacheTTL bounds how long a cached entry can survive. It is a BACKSTOP for
	// an invalidation that was somehow missed, not the freshness mechanism —
	// correctness comes from invalidating on commit.
	CacheTTL time.Duration

	// Object store (Constitution v11.0.0, Technology Stack Requirements). One
	// node, two purposes: evidence the database deliberately does not hold, and
	// event brand assets. Neither is public: every browser read is a signed link
	// (spec 032 FR-001).
	//
	// A soft dependency, in the sense the Infrastructure bullet defines. The API
	// starts and serves without it and /healthz reports degraded, not failing.
	// It differs from the cache in one honest respect: an operator flow that
	// exists to capture evidence cannot complete while it is down. No guest path
	// may FAIL for its absence.
	//
	// Empty endpoint is treated exactly like ObjectStoreEnabled=false — there is
	// no third state where the store is on but has nowhere to go, the same
	// collapse RedisURL/CacheEnabled already makes.
	ObjectStoreEndpoint  string
	ObjectStoreAccessKey string
	ObjectStoreSecretKey string
	ObjectStoreBucket    string
	// ObjectStoreRegion is LOAD-BEARING and must never be empty. minio-go's
	// PresignedPostPolicy calls getBucketLocation, which short-circuits on a
	// non-empty region and otherwise issues a live GET ?location to the store.
	// With it set, minting a credential is pure HMAC over a JSON document — zero
	// network — which is what makes it structurally impossible for a handler to
	// dial the store between BEGIN and COMMIT (Principles IV and XI).
	ObjectStoreRegion string
	ObjectStoreUseTLS bool
	// ObjectStorePublicBaseURL is the host every signed GET link is made for —
	// the address a BROWSER reaches the store at, which is not always the one this
	// process dials (spec 032 FR-009). A signature covers the host, so a link cannot
	// be re-hosted after signing; it has to be made for the right one. Empty falls
	// back to the dial endpoint, which is right for a single-host store.
	//
	// A bare origin: scheme, host and optional port, with nothing after it but an
	// optional trailing slash. minio-go's endpoint takes no path, so a path would
	// be signed wrongly without anyone noticing.
	ObjectStorePublicBaseURL string
	// ObjectStoreBrandLinkTTL is how long a signed brand link stays valid, and
	// ObjectStoreBrandLinkReuse how long one link is handed out again before a
	// fresh one is signed (spec 032 FR-010). The difference is the least life any
	// served link has left. Defaults 168h and 144h: a week, reused for six days.
	ObjectStoreBrandLinkTTL   time.Duration
	ObjectStoreBrandLinkReuse time.Duration
	// ObjectStoreEnabled is the kill switch, matching CacheEnabled's shape.
	ObjectStoreEnabled bool

	// Throttle holds every request-throttling threshold and switch
	// (Constitution Principle IX). Defaults reproduce the values that were
	// compiled in before spec 018, so a deployment configuring nothing is
	// unchanged.
	Throttle ThrottleConfig

	// VisitorTokenSecret signs the visitor token spec 029 issues when an email
	// holding a ticket is supplied (research R3). It is an ASSERTION key, not a
	// session key: the token proves the throttled, ticket-checked identification
	// endpoint accepted that email for that event, and nothing more
	// (Constitution Principle XII).
	//
	// Optional in the object store's sense. Empty switches visitor
	// identification off — the public board still renders — while a value that is
	// present but too short to be a key refuses startup, because a weak secret is
	// a configuration error that nothing at request time could report.
	VisitorTokenSecret string

	// PlatformName and PlatformInstagram are MANJO'S OWN, not an event's (spec
	// 029 FR-080).
	//
	// The visitor mission asks people to follow and tag two accounts: the
	// event's, which its organiser chooses from the accounts they already list,
	// and the platform's, which is the same at every event and is nobody's to
	// change from a console. Both default rather than being required — an
	// unnamed account on a live mission is worse than a default that is right
	// for every deployment this ships to.
	PlatformName      string
	PlatformInstagram string

	// TrustedProxyCIDRs decides where the client address comes from. Empty —
	// the default — means it is taken from the connection and X-Forwarded-For is
	// ignored, because a per-client throttle keyed on a header any caller can set
	// is not a throttle. A deployment genuinely behind a proxy names it here.
	TrustedProxyCIDRs []string
}

// CacheActive reports whether the cache should be built at all. Both the empty
// URL and the explicit kill switch collapse to the same answer so callers never
// have to test two things.
func (c *Config) CacheActive() bool { return c.CacheEnabled && c.RedisURL != "" }

// VisitorSurfaceEnabled reports whether visitor identification can issue a
// token. Unset means the surface answers "unavailable"; it never means "unsigned".
func (c *Config) VisitorSurfaceEnabled() bool { return c.VisitorTokenSecret != "" }

// ObjectStoreActive reports whether the store should be built at all. Both the
// empty endpoint and the explicit kill switch collapse to the same answer, so
// callers never have to test two things — the same shape as CacheActive.
func (c *Config) ObjectStoreActive() bool {
	return c.ObjectStoreEnabled && c.ObjectStoreEndpoint != ""
}

type loader struct {
	errs []error
}

func (l *loader) required(key string) string {
	v := os.Getenv(key)
	if v == "" {
		l.errs = append(l.errs, fmt.Errorf("%s is required but not set", key))
	}
	return v
}

func (l *loader) str(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func (l *loader) integer(key string, def int) int {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		l.errs = append(l.errs, fmt.Errorf("%s must be an integer, got %q", key, v))
		return def
	}
	return n
}

func (l *loader) float(key string, def float64) float64 {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil {
		l.errs = append(l.errs, fmt.Errorf("%s must be a number, got %q", key, v))
		return def
	}
	return n
}

func (l *loader) boolean(key string, def bool) bool {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		l.errs = append(l.errs, fmt.Errorf("%s must be a boolean, got %q", key, v))
		return def
	}
	return b
}

func (l *loader) duration(key string, def time.Duration) time.Duration {
	v := os.Getenv(key)
	if v == "" {
		return def
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		l.errs = append(l.errs, fmt.Errorf("%s must be a duration such as 12h, got %q", key, v))
		return def
	}
	return d
}

// MinVisitorTokenSecretBytes is the shortest VISITOR_TOKEN_SECRET accepted.
const MinVisitorTokenSecretBytes = 32

// Load reads configuration from the environment, reporting every problem it finds
// at once rather than failing on the first.
func Load() (*Config, error) {
	l := &loader{}

	cfg := &Config{
		AppPort:     l.str("APP_PORT", "8080"),
		AppBaseURL:  l.str("APP_BASE_URL", "http://localhost:8080"),
		FrontendURL: l.str("FRONTEND_URL", "http://localhost:3000"),

		DatabaseURL: l.required("DATABASE_URL"),

		AppTimezone: l.str(timezone.EnvVar, timezone.DefaultName),

		JWTSecret: l.required("JWT_SECRET"),
		// The STATELESS token's lifetime, and short on purpose — it is the only
		// bound on the window in which a revoked staff member keeps API access.
		JWTTTL: l.duration("JWT_TTL", 15*time.Minute),

		SessionRefreshEnabled: l.boolean("SESSION_REFRESH_ENABLED", false),
		// REAL defaults — Better Auth's own — rather than a zero standing for
		// "unset". The withdrawn design had no default lifetime and refused to
		// start without one; a sliding window has a sensible answer, and a
		// deployment that turns refresh on without tuning it gets a week.
		//
		// A malformed value is still reported by the loader whether or not
		// refresh is on, because a typo an operator cannot see is a typo that
		// surfaces on the day they finally turn it on.
		SessionTTL:       l.duration("SESSION_TTL", 168*time.Hour),
		SessionUpdateAge: l.duration("SESSION_UPDATE_AGE", 24*time.Hour),

		PGBaseURL:       l.required("PG_BASE_URL"),
		PGServerKey:     l.str("PG_SERVER_KEY", ""),
		PGClientKey:     l.str("PG_CLIENT_KEY", ""),
		PGCallbackToken: l.required("PG_CALLBACK_TOKEN"),

		PaymentSweepInterval: l.duration("PAYMENT_SWEEP_INTERVAL", 30*time.Second),
		SessionSweepInterval: l.duration("SESSION_SWEEP_INTERVAL", time.Hour),
		UploadSweepInterval:  l.duration("UPLOAD_SWEEP_INTERVAL", 15*time.Minute),
		UploadOrphanAge:      l.duration("UPLOAD_ORPHAN_AGE", 24*time.Hour),
		UploadScanInterval:   l.duration("UPLOAD_SCAN_INTERVAL", time.Minute),
		ObjectEventToken:     l.str("OBJECTSTORE_EVENT_TOKEN", ""),

		BookingHold:   l.duration("BOOKING_HOLD", time.Hour),
		PaymentWindow: l.duration("PAYMENT_WINDOW", 15*time.Minute),

		SMTPHost:     l.str("SMTP_HOST", "localhost"),
		SMTPPort:     l.integer("SMTP_PORT", 1025),
		SMTPUsername: l.str("SMTP_USERNAME", ""),
		SMTPPassword: l.str("SMTP_PASSWORD", ""),
		SMTPFrom:     l.str("SMTP_FROM", "tickets@example.com"),
		SMTPFromName: l.str("SMTP_FROM_NAME", "Event Ticketing"),

		BrandSiteName:     l.str("BRAND_SITE_NAME", "JIVE"),
		BrandSiteURL:      l.str("BRAND_SITE_URL", "https://www.jive-promotion.com/"),
		BrandSupportEmail: l.str("BRAND_SUPPORT_EMAIL", "help@manjo.co.id"),
		BrandLegalEntity:  l.str("BRAND_LEGAL_ENTITY", "PT Manjo Teknologi Indonesia"),
		BrandAttribution:  l.str("BRAND_ATTRIBUTION", "Powered By Manjo"),
		BrandCopyright:    l.str("BRAND_COPYRIGHT", "© 2026 manjo"),
		BrandLogoPath:     l.str("BRAND_LOGO_PATH", ""),

		ServiceName:    l.str("OTEL_SERVICE_NAME", "ticketing-api"),
		ServiceVersion: l.str("SERVICE_VERSION", "dev"),
		Environment:    l.str("ENVIRONMENT", "local"),
		OTLPEndpoint:   l.str("OTEL_EXPORTER_OTLP_ENDPOINT", ""),
		// 1.0 at MVP volume: a complete picture costs little and a sampled one
		// hides exactly the rare failure you went looking for.
		TraceSampleRatio: l.float("OTEL_TRACES_SAMPLER_ARG", 1.0),
		MetricsEnabled:   l.boolean("METRICS_ENABLED", true),

		RedisURL:        l.str("REDIS_URL", "redis://localhost:6379/0"),
		RedisRankingURL: l.str("REDIS_RANKING_URL", "redis://localhost:6379/1"),
		CacheEnabled:    l.boolean("CACHE_ENABLED", true),
		CacheTTL:        l.duration("CACHE_TTL", 10*time.Minute),

		ObjectStoreEndpoint:  l.str("OBJECTSTORE_ENDPOINT", "localhost:9100"),
		ObjectStoreAccessKey: l.str("OBJECTSTORE_ACCESS_KEY", "ticketing"),
		ObjectStoreSecretKey: l.str("OBJECTSTORE_SECRET_KEY", "ticketing-dev-secret"),
		ObjectStoreBucket:    l.str("OBJECTSTORE_BUCKET", "ticketing"),
		// Never defaulted to empty — see the field comment. MinIO's own default
		// region is us-east-1, so this matches a stock deployment.
		ObjectStoreRegion:        l.str("OBJECTSTORE_REGION", "us-east-1"),
		ObjectStoreUseTLS:        l.boolean("OBJECTSTORE_USE_TLS", false),
		ObjectStorePublicBaseURL: l.str("OBJECTSTORE_PUBLIC_BASE_URL", ""),
		ObjectStoreEnabled:       l.boolean("OBJECTSTORE_ENABLED", true),

		ObjectStoreBrandLinkTTL:   l.duration("OBJECTSTORE_BRAND_LINK_TTL", 168*time.Hour),
		ObjectStoreBrandLinkReuse: l.duration("OBJECTSTORE_BRAND_LINK_REUSE", 144*time.Hour),

		VisitorTokenSecret: l.str("VISITOR_TOKEN_SECRET", ""),

		PlatformName:      l.str("PLATFORM_NAME", "Manjo"),
		PlatformInstagram: strings.TrimPrefix(l.str("PLATFORM_INSTAGRAM_USERNAME", "manjoindonesia"), "@"),

		Throttle:          l.throttle(),
		TrustedProxyCIDRs: l.cidrs("TRUSTED_PROXY_CIDRS"),
	}

	// Appends rather than returns, so a bad throttle value is reported alongside
	// every other configuration problem in one pass — the contract Load() already
	// keeps for everything else.
	validateThrottle(cfg.Throttle, &l.errs)
	// Each validator APPENDS rather than returns, the contract validateThrottle
	// above already keeps: Load reports every problem in one pass, so an
	// operator fixing a bad lifetime does not restart to discover the sweep
	// interval is wrong too. Grouping changed the ORDER problems are listed in
	// and nothing else — no check was added, removed or loosened.
	validateSessions(cfg, &l.errs)
	validateSweeps(cfg, &l.errs)
	validateHolds(cfg, &l.errs)
	validateBackends(cfg, &l.errs)
	validateObjectStore(cfg, &l.errs)

	if len(l.errs) > 0 {
		msg := "invalid configuration:"
		for _, e := range l.errs {
			msg += "\n  - " + e.Error()
		}
		return nil, fmt.Errorf("%s", msg)
	}
	return cfg, nil
}

// validateSessions checks the staff-session and stateless-token lifetimes
// (spec 030).
//
// A MALFORMED value is reported by the loader alone. It falls back to a DEFAULT
// that is always valid, so no range check here can fire on it — a second message
// would describe the fallback rather than what the operator typed, and send them
// looking for a value they never wrote.
//
// Each message names a value that WOULD work (FR-020). "168h" rather than "7d"
// because a Go duration has no day unit, and `7d` is the first thing anyone
// types — the loader refuses it with the format, which is correct and does not
// say what a week looks like.
func validateSessions(cfg *Config, errs *[]error) {
	// Spec 030, the session settings.
	//
	// A MALFORMED value is reported by the loader alone. It falls back to a
	// DEFAULT that is always valid, so no range check below can fire on it — a
	// second message would describe the fallback rather than what the operator
	// typed, and send them looking for a value they never wrote.
	//
	// Each message names a value that WOULD work (FR-020). "168h" rather than
	// "7d" because a Go duration has no day unit, and `7d` is the first thing
	// anyone types — the loader refuses it with the format, which is correct
	// and does not say what a week looks like.

	// CHECKED WHATEVER THE SWITCH SAYS, because SESSION_TTL now governs both
	// modes: from the last use with refresh on, from sign-in with it off. It
	// was conditional while a separate JWT_TTL covered the off mode, and
	// folding that away is what makes this unconditional.
	if cfg.SessionTTL <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"SESSION_TTL must be positive, got %s; "+
				"set a duration such as 168h (7 days)", cfg.SessionTTL))
	}
	// NEGATIVE is refused whether or not refresh is on, because it is
	// meaningless rather than merely unused, and zero is NOT: `0s` means renew
	// on every request (Better Auth's `updateAge: 0`) and is a legal choice.
	if cfg.SessionUpdateAge < 0 {
		*errs = append(*errs, fmt.Errorf(
			"SESSION_UPDATE_AGE must not be negative, got %s; "+
				"set 0s to refresh on every request, or a duration such as 24h",
			cfg.SessionUpdateAge))
	}
	// The comparison is checked only when refresh is ON: with it off the update
	// age governs nothing — nothing is written — and refusing to start over a
	// value nobody is using is a refusal an operator cannot act on.
	//
	// Guarded on a sane lifetime too; comparing against a non-positive one
	// would add a second message about the same mistake.
	if cfg.SessionRefreshEnabled && cfg.SessionTTL > 0 &&
		cfg.SessionUpdateAge > cfg.SessionTTL {
		*errs = append(*errs, fmt.Errorf(
			"SESSION_UPDATE_AGE (%s) must not exceed SESSION_TTL (%s); "+
				"a session would expire before it could ever be refreshed",
			cfg.SessionUpdateAge, cfg.SessionTTL))
	}
	// The stateless token is minted whatever the switch says, and its lifetime
	// is the ONLY bound on the window in which a revoked staff member keeps API
	// access (constitution 10.0.0).
	//
	// DELIBERATELY NOT CHECKED against the session lifetime. A stateless token
	// outliving its session is exactly what the amendment admits; refusing it
	// here would refuse the feature. The exposure is documented where the
	// setting lives instead, which is what the amendment requires.
	if cfg.JWTTTL <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"JWT_TTL must be positive, got %s; "+
				"set a short duration such as 15m", cfg.JWTTTL))
	}
}

// validateSweeps checks the background sweep cadences and the orphan window.
//
// These are all "must be positive" except UPLOAD_ORPHAN_AGE, whose floor is the
// upload credential's lifetime rather than zero — see the comment on it.
func validateSweeps(cfg *Config, errs *[]error) {
	if cfg.PaymentSweepInterval <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"PAYMENT_SWEEP_INTERVAL must be positive, got %s", cfg.PaymentSweepInterval))
	}
	if cfg.SessionSweepInterval <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"SESSION_SWEEP_INTERVAL must be positive, got %s", cfg.SessionSweepInterval))
	}
	if cfg.UploadSweepInterval <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"UPLOAD_SWEEP_INTERVAL must be positive, got %s", cfg.UploadSweepInterval))
	}
	if cfg.UploadScanInterval <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"UPLOAD_SCAN_INTERVAL must be positive, got %s", cfg.UploadScanInterval))
	}
	// Floored at the credential TTL rather than at zero. A positive-but-tiny
	// value is the dangerous setting, not an absent one: it passes a `> 0` check
	// and then deletes rows whose objects are still being uploaded.
	if cfg.UploadOrphanAge < 10*time.Minute {
		*errs = append(*errs, fmt.Errorf(
			"UPLOAD_ORPHAN_AGE must be at least 10m (the upload credential lifetime), got %s",
			cfg.UploadOrphanAge))
	}
}

// validateHolds checks the two windows a guest's order lives inside.
func validateHolds(cfg *Config, errs *[]error) {
	if cfg.BookingHold <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"BOOKING_HOLD must be positive, got %s", cfg.BookingHold))
	}
	if cfg.PaymentWindow <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"PAYMENT_WINDOW must be positive, got %s", cfg.PaymentWindow))
	}
}

// validateBackends checks the settings that name or govern something outside
// this process: the timezone, the two Redis databases, the read cache, the
// visitor token secret and the payment gateway's address.
func validateBackends(cfg *Config, errs *[]error) {
	// Checked after loading rather than inside the duration helper: a bad value
	// must be reported alongside every other configuration problem, not instead of
	// them.
	//
	// The QR_REFRESH_AFTER < PAYMENT_WINDOW < PAYMENT_EXPIRY interdependency that
	// used to live here is deliberately DELETED rather than loosened (FR-030).
	// None of the three still means what it did: the first is no longer sent, the
	// second is no longer ours to decide, and the third has nothing to drive. A
	// check comparing values that have lost their old meaning is worse than no
	// check, because it still looks like it is protecting something.
	// A typo here would move every award boundary and every printed date by
	// hours, and nothing downstream could report it as a configuration problem —
	// the awards would simply reset on the wrong day. So it is resolved HERE,
	// once, and a name that will not load stops the process.
	if _, err := timezone.Resolve(cfg.AppTimezone); err != nil {
		*errs = append(*errs, err)
	}
	// The separation is the whole point, so a configuration that undoes it is
	// refused rather than warned about: sharing one database would make a
	// cache flush corrupt the leaderboard, which is the failure this split
	// exists to prevent and the one nobody would attribute to a config typo.
	// No empty-string guard: `loader.str` treats an unset OR empty variable as
	// "use the default", so neither of these can be "" and a `!= ""` clause here
	// would be a branch no configuration can reach.
	if cfg.RedisURL == cfg.RedisRankingURL {
		*errs = append(*errs, fmt.Errorf(
			"REDIS_RANKING_URL must not equal REDIS_URL (%s): the read cache is "+
				"disposable and the leaderboard is not, so they must not share a database",
			cfg.RedisURL))
	}
	// A non-positive TTL would write entries that expire immediately or never —
	// the first silently disables the cache, the second removes the backstop that
	// bounds a missed invalidation. Only checked when the cache is actually on.
	if cfg.CacheActive() && cfg.CacheTTL <= 0 {
		*errs = append(*errs, fmt.Errorf(
			"CACHE_TTL must be positive, got %s", cfg.CacheTTL))
	}
	// HS256 with a short key is forgeable offline, and a forged visitor token
	// would skip the identification throttle and ticket check it exists to prove.
	if cfg.VisitorSurfaceEnabled() && len(cfg.VisitorTokenSecret) < MinVisitorTokenSecretBytes {
		*errs = append(*errs, fmt.Errorf(
			"VISITOR_TOKEN_SECRET must be at least %d bytes when set, got %d",
			MinVisitorTokenSecretBytes, len(cfg.VisitorTokenSecret)))
	}
	// A present-but-unusable address must stop the deployment too (FR-027).
	// Configuration is read only at startup, so there is no last-known-good to
	// fall back to at request time — the alternative to refusing here is failing
	// on the first guest's checkout.
	if cfg.PGBaseURL != "" {
		if err := validateBaseURL(cfg.PGBaseURL); err != nil {
			*errs = append(*errs, fmt.Errorf("PG_BASE_URL %w", err))
		}
	}
}

// MaxSignedLinkTTL is the longest a SigV4 query-signed link may be valid for.
// minio-go refuses anything longer (isValidExpiry), and it would do so on a
// guest's request rather than here.
const MaxSignedLinkTTL = 7 * 24 * time.Hour

// validateObjectStore checks the signed-link settings (spec 032 FR-009, FR-010).
//
// Only when the store is on: a store that is switched off signs nothing, and a
// leftover value must not stop a deployment that turned it off on purpose.
func validateObjectStore(cfg *Config, errs *[]error) {
	if !cfg.ObjectStoreActive() {
		return
	}
	ttl, reuse := cfg.ObjectStoreBrandLinkTTL, cfg.ObjectStoreBrandLinkReuse
	if ttl > MaxSignedLinkTTL {
		*errs = append(*errs, fmt.Errorf(
			"OBJECTSTORE_BRAND_LINK_TTL must be at most 168h, the longest a signed link "+
				"may live, got %s", ttl))
	}
	if reuse <= 0 || reuse >= ttl {
		*errs = append(*errs, fmt.Errorf(
			"OBJECTSTORE_BRAND_LINK_REUSE must be positive and shorter than "+
				"OBJECTSTORE_BRAND_LINK_TTL (%s) so every link handed out has life left, "+
				"such as 144h, got %s", ttl, reuse))
	}
	if cfg.ObjectStorePublicBaseURL != "" {
		if err := validateStoreOrigin(cfg.ObjectStorePublicBaseURL); err != nil {
			*errs = append(*errs, fmt.Errorf("OBJECTSTORE_PUBLIC_BASE_URL %w", err))
		}
	}
}

// validateStoreOrigin reports why an address cannot be the host signed links
// are made for. The same scheme-and-host rule as the gateway address, plus: no
// path beyond a trailing slash, no query, no fragment.
func validateStoreOrigin(raw string) error {
	if err := validateBaseURL(raw); err != nil {
		return err
	}
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("is not a usable address: %w", err)
	}
	if (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery {
		return fmt.Errorf("must be a bare origin such as https://storage.example.com, "+
			"with no path, query or fragment, got %q", raw)
	}
	return nil
}

// validateBaseURL reports why an address cannot be used as a gateway endpoint.
//
// url.Parse alone is far too permissive to be a check — it accepts "not a url"
// happily as a relative path — so the scheme and host are asserted explicitly.
// The message names the problem rather than just the variable, because the
// operator reading it at boot cannot see the value from the log line alone.
func validateBaseURL(raw string) error {
	// The rule is pkg/weblink's (consolidated 2026-09-16); these sentences stay
	// here because an operator reads them at boot, out of a log line that does
	// not show the value.
	_, err := weblink.Parse(raw)
	switch {
	case errors.Is(err, weblink.ErrScheme):
		return fmt.Errorf("must be an http:// or https:// address, got %q", raw)
	case errors.Is(err, weblink.ErrNoHost):
		return fmt.Errorf("has no host, got %q", raw)
	case err != nil:
		return fmt.Errorf("is not a usable address: %w", err)
	}
	return nil
}
