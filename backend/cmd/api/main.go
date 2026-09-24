// Command api is the Event Ticketing HTTP server: the single deployable of the
// modular monolith. It owns process startup, dependency wiring, and routing —
// deliberately the only place where domains are connected to one another.
package main

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/google/uuid"
	"github.com/labstack/echo/v4"
	"github.com/labstack/echo/v4/middleware"
	"github.com/prometheus/client_golang/prometheus"
	"go.opentelemetry.io/contrib/instrumentation/github.com/labstack/echo/otelecho"

	"github.com/manjo/ticketing/backend/internal/auth"
	"github.com/manjo/ticketing/backend/internal/event"
	"github.com/manjo/ticketing/backend/internal/notification"
	"github.com/manjo/ticketing/backend/internal/order"
	"github.com/manjo/ticketing/backend/internal/payment"
	"github.com/manjo/ticketing/backend/internal/points"
	"github.com/manjo/ticketing/backend/internal/ticket"
	"github.com/manjo/ticketing/backend/pkg/cache"
	"github.com/manjo/ticketing/backend/pkg/config"
	"github.com/manjo/ticketing/backend/pkg/db"
	"github.com/manjo/ticketing/backend/pkg/httpx"
	"github.com/manjo/ticketing/backend/pkg/logger"
	"github.com/manjo/ticketing/backend/pkg/objectstore"
	"github.com/manjo/ticketing/backend/pkg/observability"
)

const (
	startupTimeout  = 15 * time.Second
	shutdownTimeout = 30 * time.Second
)

// rateLimit returns the per-IP limiter for a surface, or a pass-through when it
// is switched off.
//
// The group is constructed either way by the caller — see httpx.PassThrough for
// why a disabled surface must not simply lose its group.
func rateLimit(active bool, requestsPerSecond float64, burst int, idleFor time.Duration) echo.MiddlewareFunc {
	if !active {
		return httpx.PassThrough()
	}
	return httpx.RateLimitPerIP(requestsPerSecond, burst, idleFor)
}

// reportThrottleConfig writes the throttle configuration actually in force to
// the log at startup, so a deployment that believes it changed a limit can
// confirm that it did (spec 018 FR-017).
//
// Deliberately NOT exposed on /healthz or any other endpoint: that route is
// public and unauthenticated, and publishing exact thresholds converts a limit
// into a documented allowance for anyone who asks.
func reportThrottleConfig(log *logger.Logger, cfg *config.Config) {
	t := cfg.Throttle

	if !t.Enabled {
		log.Warn("request throttling is DISABLED for every surface; " +
			"booking holds quota, checkout opens paid gateway sessions, the guest resend " +
			"sends real mail, and held-open status connections are unbounded — all unauthenticated")
		return
	}

	surface := func(p config.ThrottlePolicy) string {
		if !p.Active(t.Enabled) {
			return "off"
		}
		return fmt.Sprintf("%g/s burst %d", p.Rate, p.Burst)
	}
	resend := "off"
	if t.Resend.Active(t.Enabled) {
		resend = fmt.Sprintf("1 per %s burst %d", t.Resend.Window, t.Resend.Burst)
	}
	stream := "off"
	if t.StatusStream.Active(t.Enabled) {
		stream = fmt.Sprintf("%d concurrent", t.StatusStream.MaxConns)
	}
	boardStream := "off"
	if t.LeaderboardStream.Active(t.Enabled) {
		boardStream = fmt.Sprintf("%d concurrent", t.LeaderboardStream.MaxConns)
	}
	lockout := "off"
	if t.Lockout.Active(t.Enabled) {
		lockout = fmt.Sprintf("%d failures per %s", t.Lockout.Threshold, t.Lockout.Window)
	}

	// `register` was active but unreported before spec 027 — an operator
	// reading this line to check what was on would have concluded, wrongly,
	// that the registration surface had no limit. Added here because leaving a
	// known gap in a statement being edited anyway is worse than the line.
	log.Info("request throttling configured",
		"idle_retention", t.IdleTTL.String(),
		"book", surface(t.Book),
		"availability", surface(t.Availability),
		"checkout", surface(t.Checkout),
		"register", surface(t.Register),
		"staff_login", surface(t.StaffLogin),
		"resend", resend,
		"status_stream", stream,
		// Spec 029's visitor surface. The daily story allowance is NOT here: it
		// keys on a typed email and lives in the database (Principle IX).
		"visitor_identify", surface(t.VisitorIdentify),
		"visitor_username", surface(t.VisitorUsername),
		"visitor_submit", surface(t.VisitorSubmit),
		"leaderboard_stream", boardStream,
		"account_lockout", lockout,
		"client_ip", clientIPSource(cfg))
}

func clientIPSource(cfg *config.Config) string {
	if len(cfg.TrustedProxyCIDRs) == 0 {
		return "connection (X-Forwarded-For ignored)"
	}
	return "X-Forwarded-For from " + strings.Join(cfg.TrustedProxyCIDRs, ",")
}

func main() {
	log := logger.New(logger.ParseLevel(os.Getenv("LOG_LEVEL")))

	if err := run(log); err != nil {
		log.Error("server exited with an error", "error", err.Error())
		os.Exit(1)
	}
}

// buildCaches wires the read cache, the leaderboard ranking store and the
// metrics registry, and returns the func that closes whatever it opened.
//
// ─────────────────────────────────────────────────────────────────────────────
// THE CLEANUP IS RETURNED RATHER THAN DEFERRED, and that is why this is a
// function at all rather than a section of run().
//
// These connections must outlive the builder by the entire life of the server.
// A `defer rc.Close()` in here would close Redis the moment the builder
// returned, and nothing would fail: `cache.Redis` would go on answering, every
// call would error, and each error is logged-and-continued by design — so the
// API would serve every list from the database while reporting a healthy cache.
// The caller defers what comes back.
// ─────────────────────────────────────────────────────────────────────────────
func buildCaches(startupCtx context.Context, cfg *config.Config, log *logger.Logger) (
	cache.Lists, cache.Ranking, cache.Links, *prometheus.Registry, func(),
) {
	var closeFns []func()
	// The reusable signed brand-image links (spec 032, surface `brand_links`),
	// on the READ-CACHE connection when the cache is on — never the ranking one:
	// an entry is derived and flush-safe, the read cache's disposability. NoOp
	// otherwise, so with the cache off every read signs afresh (FR-014, killable).
	var linkCache cache.Links = cache.NoOpLinks{}
	//
	// A read cache in front of the list endpoints, and nothing more (Constitution
	// Principle VII). It is a SOFT dependency by design: a dial failure here logs
	// and continues, because an API that refuses to start because a cache is down
	// has turned an accelerator into a liability.
	//
	// cacheRegistry is the same registry the HTTP metrics use when metrics are on,
	// so cache counters appear on the existing /metrics endpoint rather than a
	// second one.
	var listCache cache.Lists = cache.NoOp{}
	// The ranking store, built from the same connection when the cache is on.
	// NoOp otherwise, so the kill switch stays a substitution: with it disabled
	// every ranking read rebuilds from the ledger — slow, and exactly correct,
	// which is the property that makes throwing the switch safe.
	var rankingCache cache.Ranking = cache.NoOpRanking{}
	var metricsRegistry *prometheus.Registry
	if cfg.MetricsEnabled {
		metricsRegistry = prometheus.NewRegistry()
	}
	if cfg.CacheActive() {
		// A nil registry is fine — NewMetrics skips registration and the counters
		// become cheap no-ops, which is exactly right when metrics are off.
		var reg prometheus.Registerer
		if metricsRegistry != nil {
			reg = metricsRegistry
		}
		rc, err := cache.NewRedis(cfg.RedisURL, cfg.CacheTTL, log, reg)
		if err != nil {
			// A malformed URL is a configuration error, not a runtime one — but it
			// still must not stop the API from serving.
			log.Error("cache disabled: REDIS_URL could not be parsed", "error", err.Error())
		} else {
			closeFns = append(closeFns, func() { _ = rc.Close() })
			listCache = rc
			linkCache = rc.Links()

			/*
				A SECOND connection, on its own database (spec 027).

				The read cache and the leaderboard have opposite disposability.
				Every entry in db0 can be recomputed from Postgres on the next
				request, so flushing it costs latency; the ranking's sorted sets
				are materialised once per window and then moved incrementally by
				each award, so flushing them drops every increment since and
				returns wrong totals silently. Sharing a database would make the
				operation that is SAFE for one corrupt the other.

				A failure here leaves the ranking disabled and the read cache
				running, which is the right asymmetry: the leaderboard falls back
				to deriving from the ledger, and no guest path is touched.
			*/
			/*
				NIL registerer, not `reg`.

				`cache.NewMetrics` registers a fixed set of collector NAMES, and
				Prometheus refuses a duplicate registration by panicking — so
				passing the same registry to a second connection takes the
				process down at start-up. It did, the first time this ran.

				The counters describe the READ CACHE's hit rate and would be
				meaningless summed with a ranking store that is never "missed" in
				the same sense. A nil registerer makes them cheap no-ops, which
				is what `NewMetrics` already does when metrics are off.
			*/
			rrc, rankErr := cache.NewRedis(cfg.RedisRankingURL, cfg.CacheTTL, log, nil)
			if rankErr != nil {
				log.Error("leaderboard ranking disabled: REDIS_RANKING_URL could not be parsed",
					"error", rankErr.Error())
			} else {
				closeFns = append(closeFns, func() { _ = rrc.Close() })
				rankingCache = cache.NewRedisRanking(rrc, cfg.CacheTTL)
			}
			pingCtx, cancelPing := context.WithTimeout(startupCtx, 2*time.Second)
			if err := rc.Ping(pingCtx); err != nil {
				log.Warn("cache is not reachable at startup; serving from the database until it appears",
					"error", err.Error())
				// The master-data refresh below did not run. Said out loud rather
				// than left silent: master data has no write path, so startup is
				// the ONLY event that makes a migration's change visible, and a
				// boot that skipped it can serve a pre-migration list. What bounds
				// that window is CACHE_TTL, which is exactly the "backstop for an
				// invalidation that was somehow missed" it is documented to be.
				// Refusing to start is not an option: Principle VII requires the
				// API to start and serve with the cache absent (spec 023 FR-008a).
				log.Warn("master data was not refreshed at startup; a pre-migration list may be served until the TTL lapses",
					"ttl", cfg.CacheTTL.String())
			} else {
				log.Info("connected to the cache", "ttl", cfg.CacheTTL.String())
				// Master data is reachable only by migration, so it has no commit
				// to invalidate on. Service start is its triggering event
				// (Constitution VII, third case, v6.1.0): a migration always
				// arrives with a deployment, and a deployment restarts the
				// service. One instance starting clears it for all of them,
				// because the generation counter is shared.
				//
				// Master() and NOTHING else (FR-009). FlushAll here, or passing a
				// second scope, would discard the event catalogue and every admin
				// order list on every single boot — surfaces that are expensive to
				// rebuild and were already correct by their own write-triggered
				// invalidation.
				if err := rc.Invalidate(startupCtx, cache.Master()); err != nil {
					log.Warn("could not refresh master data at startup; the TTL bounds any staleness",
						"error", err.Error(), "ttl", cfg.CacheTTL.String())
				} else {
					log.Info("master data refreshed at startup", "scope", cache.Master().String())
				}
			}
			cancelPing()
		}
	} else {
		log.Info("cache disabled by configuration; every list read goes to the database")
	}

	return listCache, rankingCache, linkCache, metricsRegistry, func() {
		// Reverse order, the way the deferred closes this replaced ran.
		for i := len(closeFns) - 1; i >= 0; i-- {
			closeFns[i]()
		}
	}
}

// buildObjectStore wires the proof/brand object store, or the NoOp that refuses
// in its place, and the producer of signed brand links.
//
// The links are nil when the store is off: there is nothing to sign, and every
// brand surface then shows its placeholder (spec 032 FR-018).
//
// It opens nothing that needs closing — the MinIO client is stateless over
// HTTP — so unlike buildCaches it returns no cleanup.
func buildObjectStore(startupCtx context.Context, cfg *config.Config, log *logger.Logger, links cache.Links) (objectstore.Proofs, *objectstore.BrandLinks) {
	//
	// Built on the same shape as the cache above: a NoOp by default, replaced
	// only when the configuration is complete, so the kill switch is a
	// substitution rather than a branch inside a domain.
	//
	// It differs from the cache in one respect that matters. An unreachable
	// cache costs latency; an unreachable store costs a tenant sale, because a
	// sale exists to capture evidence and there is nowhere to put it. The API
	// still starts — no guest path touches the store, and refusing to boot
	// would take the guest journey down to protect a staff one — but the
	// failure is logged at Error rather than Warn, because someone has to know.
	var proofStore objectstore.Proofs = objectstore.NoOp{}
	var brandLinks *objectstore.BrandLinks
	if cfg.ObjectStoreActive() {
		store, err := objectstore.New(objectstore.Options{
			Endpoint:  cfg.ObjectStoreEndpoint,
			AccessKey: cfg.ObjectStoreAccessKey,
			SecretKey: cfg.ObjectStoreSecretKey,
			Bucket:    cfg.ObjectStoreBucket,
			Region:    cfg.ObjectStoreRegion,
			UseTLS:    cfg.ObjectStoreUseTLS,
			// The address a BROWSER uses, which under Docker is not the one
			// this process dials. Every signed GET link is made for it.
			PublicBase: cfg.ObjectStorePublicBaseURL,
		})
		if err != nil {
			log.Error("object store disabled: it could not be configured", "error", err.Error())
		} else {
			proofStore = store
			// The ONE producer of brand-image links (spec 032 FR-005): a week-long
			// link, handed out again for six days, through the read cache.
			brandLinks = objectstore.NewBrandLinks(store, links,
				cfg.ObjectStoreBrandLinkTTL, cfg.ObjectStoreBrandLinkReuse, time.Now)
			pingCtx, cancelPing := context.WithTimeout(startupCtx, 2*time.Second)
			if err := store.Ping(pingCtx); err != nil {
				log.Error("object store is not reachable at startup; tenant sales will refuse until it appears",
					"error", err.Error(), "bucket", cfg.ObjectStoreBucket)
			} else {
				log.Info("connected to the object store", "bucket", cfg.ObjectStoreBucket)
			}
			cancelPing()
		}
	} else {
		log.Info("object store disabled by configuration; tenant sales requiring a proof will refuse")
	}

	return proofStore, brandLinks
}

func run(log *logger.Logger) error {
	// Local convenience only: real environment variables always win, and a
	// missing file is the normal case in a container.
	if err := config.LoadDotEnv(); err != nil {
		return err
	}

	cfg, err := config.Load()
	if err != nil {
		return err
	}

	// Installed before the pool and the router so their instrumentation has a
	// provider to report to. With no OTLP endpoint configured this is a no-op and
	// the service behaves exactly as before.
	shutdownTracing, err := observability.InitTracing(context.Background(), observability.TracingConfig{
		ServiceName:    cfg.ServiceName,
		ServiceVersion: cfg.ServiceVersion,
		Environment:    cfg.Environment,
		OTLPEndpoint:   cfg.OTLPEndpoint,
		SampleRatio:    cfg.TraceSampleRatio,
	})
	if err != nil {
		return err
	}
	if cfg.OTLPEndpoint != "" {
		log.Info("exporting traces", "endpoint", cfg.OTLPEndpoint, "sample_ratio", cfg.TraceSampleRatio)
	}

	// Service identity on every log line, so Loki can filter by service and
	// environment without relying on container labels alone.
	log = log.With(
		"service_name", cfg.ServiceName,
		"service_version", cfg.ServiceVersion,
		"environment", cfg.Environment,
	)

	startupCtx, cancelStartup := context.WithTimeout(context.Background(), startupTimeout)
	defer cancelStartup()

	pool, err := db.NewPool(startupCtx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()
	log.Info("connected to the database")

	// --- Cache and object store -------------------------------------------
	//
	// Both are built by their own function below, and both return a CLEANUP the
	// composition root defers. That is the load-bearing part: the connections
	// they open must live as long as the server, so a builder cannot defer its
	// own Close — doing so would shut Redis down at the bottom of the builder
	// and leave every later read falling through to the database, silently.
	listCache, rankingCache, linkCache, metricsRegistry, closeCaches := buildCaches(startupCtx, cfg, log)
	defer closeCaches()

	proofStore, brandLinks := buildObjectStore(startupCtx, cfg, log, linkCache)
	// An untyped nil when the store is off. A nil *BrandLinks inside the
	// interface would be a non-nil interface, and the first logo read would
	// dereference it.
	var eventBrandLinks event.BrandLinker
	if brandLinks != nil {
		eventBrandLinks = brandLinks
	}
	// --- Repositories -----------------------------------------------------

	authRepo := auth.NewRepository(pool)
	eventRepo := event.NewRepository(pool)
	orderRepo := order.NewRepository(pool)
	paymentRepo := payment.NewRepository(pool)
	ticketRepo := ticket.NewRepository(pool)

	// --- Gateway ----------------------------------------------------------

	// There is no sandbox/production selection and no compiled-in hostname: the
	// address comes from configuration or the process does not start (FR-026).
	// Nothing here can recognise a *stale* address, which is a deliberate,
	// recorded trade — catching that belongs to deployment tooling.
	gateway := payment.NewManjoGateway(payment.ManjoConfig{
		BaseURL:        cfg.PGBaseURL,
		ServerKey:      cfg.PGServerKey,
		ClientKey:      cfg.PGClientKey,
		CallbackToken:  cfg.PGCallbackToken,
		ExpectedWindow: cfg.PaymentWindow,
		HTTPClient: &http.Client{
			// Well inside a guest's patience, and short enough that two retries on
			// top of it still fit inside one (FR-007c).
			Timeout: 8 * time.Second,
		},
		Log: log,
	})
	log.Info("payment gateway configured", "provider", gateway.Name(), "base_url", cfg.PGBaseURL)

	// --- Services, wired through the adapters in adapters.go --------------
	//
	// orderRepo satisfies event.OrderChecker structurally, so the event domain
	// gets its delete guards and sold counts without importing internal/order.

	eventSvc := event.NewService(pool, eventRepo, orderRepo, log).WithCache(listCache)

	// Held as a variable because it needs the payment service back-wired into it
	// once that exists — see the comment on gatewayAdapter.payments.
	checkoutGateway := &gatewayAdapter{gateway: gateway, log: log}

	// checkoutGateway serves two of this package's contracts: the gateway itself,
	// and the read-back of what a started payment was recorded under (spec 017).
	// Its `payments` back-reference is assigned below, once the payment service
	// exists — the same loop, for the same reason.
	orderSvc := order.NewService(pool, orderRepo,
		eventProviderAdapter{events: eventSvc},
		checkoutGateway,
		log).WithPaymentRecords(checkoutGateway).WithCache(listCache).WithTimers(order.Timers{
		BookingHold:   cfg.BookingHold,
		PaymentWindow: cfg.PaymentWindow,
	})

	adminOrderSvc := order.NewAdminService(orderRepo, orderEventLookupAdapter{events: eventSvc}).WithCache(listCache)

	// The guest's own order page: read-only, unauthenticated, keyed by order
	// number.
	publicOrderSvc := order.NewPublicService(orderRepo, orderEventLookupAdapter{events: eventSvc})

	// `WithCache` is what makes an admission reach the admin attendee list
	// (spec 027 FR-263). That list renders ticket status, scan time and scanner
	// and is cached under the Orders scope; this domain invalidated nothing until
	// 2026-09-14, so every scan left the cached list serving the previous state.
	// The service reads nothing through the cache — a door decision is made
	// against PostgreSQL.
	ticketSvc := ticket.NewService(pool, ticketRepo, orderRepo, log).WithCache(listCache)

	// A pointer, because payments is wired after the payment service exists —
	// the same loop checkoutGateway closes below, for the same reason: the two
	// services are mutually dependent and this file is where that is allowed.
	deliveryOrders := &notificationOrderAdapter{orders: orderRepo, guestReads: publicOrderSvc}

	notificationSvc := notification.NewService(
		deliveryOrders,
		notificationTicketAdapter{tickets: ticketRepo},
		notification.NewSMTPMailer(notification.SMTPConfig{
			Host:     cfg.SMTPHost,
			Port:     cfg.SMTPPort,
			Username: cfg.SMTPUsername,
			Password: cfg.SMTPPassword,
			From:     cfg.SMTPFrom,
			FromName: cfg.SMTPFromName,
		}),
		// Platform-wide branding for the email and both attachments (spec 016
		// FR-035). Identical on every order — the event's own name, venue and
		// address are the only things that vary, and those ride on the order.
		notification.Branding{
			SiteName:     cfg.BrandSiteName,
			SiteURL:      cfg.BrandSiteURL,
			SupportEmail: cfg.BrandSupportEmail,
			LegalEntity:  cfg.BrandLegalEntity,
			Attribution:  cfg.BrandAttribution,
			Copyright:    cfg.BrandCopyright,
			LogoPath:     cfg.BrandLogoPath,
		},
		log)

	paymentSvc := payment.NewService(pool, paymentRepo, gateway,
		paymentOrderAdapter{orders: orderRepo},
		eventSvc,                               // payment.QuotaRestorer
		quotaReserverAdapter{events: eventSvc}, // payment.QuotaReserver — the settle path takes seats back
		paymentOrderAdapter{orders: orderRepo}, // payment.OrderReleaser — EXPIRED → PAID and nothing else
		ticketSvc,                              // payment.TicketIssuer
		ticketDelivererAdapter{notifications: notificationSvc}, // payment.TicketDeliverer (narrows the spec-011 recipient list)
		log).WithCache(listCache, eventSvc) // eventSvc satisfies payment.EventScopeLookup

	// Closes the loop: a checkout whose session-open is refused as a duplicate
	// reference releases its seats and records why, on the order's own history.
	checkoutGateway.payments = paymentSvc

	// And the other loop: the receipt names the instrument the guest actually
	// paid with and when it settled, both of which live on the payments table.
	deliveryOrders.payments = paymentSvc

	// Free registration's post-commit work (spec 022). The SAME two values the
	// payment webhook uses, satisfying order's own identically-shaped interfaces
	// — a domain may not import another domain's interfaces, so both declare
	// their own and this file, the one place allowed to see every domain,
	// satisfies both from one ticket service and one deliverer.
	//
	// Wired here rather than at construction because orderSvc is built before
	// ticketSvc and notificationSvc exist. Same loop, same reason, as the two
	// back-references above.
	orderSvc.WithFulfillment(
		ticketSvc, // order.TicketIssuer
		ticketDelivererAdapter{notifications: notificationSvc}, // order.TicketDeliverer
	)

	// The auth stack. One token issuer serves both signing and verification, so
	// a token minted here is the one the middleware below accepts — the two
	// cannot drift apart into a secret mismatch nobody notices until sign-in
	// starts failing in production.
	//
	// How long a sign-in lasts depends on whether refresh is on (spec 030), and
	// SESSION_TTL is the length either way — only the end it is counted from
	// changes:
	//
	// OFF: SESSION_TTL from the password sign-in, and it never moves. Exactly
	// what a session did before this feature.
	//
	// ON: the session SLIDES. SESSION_TTL from its LAST USE, pushed forward at
	// most once per SESSION_UPDATE_AGE — Better Auth's model. There is no
	// absolute ceiling: a session ends by going a whole lifetime unused, or by
	// being revoked.
	//
	// The settings are read ONCE, here. A change takes effect on restart
	// (FR-016), and startup has already refused every combination that cannot
	// work.
	// The STATELESS carrier (US4, constitution 10.0.0). Signed with the same
	// secret as everything else this process signs, so rotating JWT_SECRET
	// invalidates every issued token at once — the only thing that can, since
	// there is no denylist and will not be one.
	authTokens := auth.NewStaffTokens(cfg.JWTSecret, cfg.JWTTTL)
	authSessions := auth.NewSessions(authRepo, cfg.SessionTTL).WithRefresh(auth.RefreshPolicy{
		Enabled:   cfg.SessionRefreshEnabled,
		TTL:       cfg.SessionTTL,
		UpdateAge: cfg.SessionUpdateAge,
	})
	// Said out loud at startup, because "am I refreshing?" is the first question
	// asked when a staff member reports being signed out, and the answer is
	// otherwise only in an operator's environment.
	log.Info("staff session refresh",
		"enabled", cfg.SessionRefreshEnabled,
		"ttl", cfg.SessionTTL.String(),
		"update_age", cfg.SessionUpdateAge.String())
	// Which routes each role holds, read ONCE — `role_permissions` is seed data,
	// written by migrations and nothing else (research R4). The stateless path
	// authorizes against this instead of re-reading per request, because it
	// reads no row at all.
	//
	// A FAILURE HERE FAILS STARTUP, deliberately. A map that quietly loaded
	// nothing would authorize nothing on that path, and "every bearer request
	// is 403" reads as a permissions bug rather than as a boot problem — the
	// kind of thing that costs an afternoon at an event.
	// `startupCtx` carries the startup timeout, so a database that cannot answer
	// fails the boot rather than hanging it.
	authRoutes, err := auth.LoadRouteMap(startupCtx, authRepo)
	if err != nil {
		return fmt.Errorf("load staff route map: %w", err)
	}
	log.Info("staff route map loaded",
		"routes", authRoutes.Size(), "jwt_ttl", cfg.JWTTTL.String())

	authSvc := auth.NewService(pool, authRepo, authSessions, authTokens, log)

	// --- HTTP -------------------------------------------------------------

	e := echo.New()
	e.HideBanner = true
	e.HidePort = true
	e.HTTPErrorHandler = httpx.ErrorHandler(log)

	// Where the client address comes from, and therefore what every per-client
	// throttle is keyed on (Constitution Principle IX).
	//
	// Echo's default, with no extractor installed, returns the first
	// caller-supplied X-Forwarded-For value — so a client rotating that header
	// buys a fresh bucket per request and every per-IP limit below is
	// decorative. Taking the address from the connection is the only safe
	// default; a deployment genuinely behind a proxy names it in
	// TRUSTED_PROXY_CIDRS and gets header-based identification back.
	if len(cfg.TrustedProxyCIDRs) == 0 {
		e.IPExtractor = echo.ExtractIPDirect()
	} else {
		trust := make([]echo.TrustOption, 0, len(cfg.TrustedProxyCIDRs))
		for _, cidr := range cfg.TrustedProxyCIDRs {
			_, netw, err := net.ParseCIDR(cidr)
			if err != nil {
				return err // config validation already rejected this; belt and braces
			}
			trust = append(trust, echo.TrustIPRange(netw))
		}
		e.IPExtractor = echo.ExtractIPFromXFFHeader(trust...)
		log.Info("trusting X-Forwarded-For from configured proxies", "cidrs", cfg.TrustedProxyCIDRs)
	}
	e.Use(middleware.Recover())
	e.Use(middleware.RequestID())

	// Tracing first, so every later middleware and handler runs inside the
	// request span and its logs carry the trace id.
	e.Use(otelecho.Middleware(cfg.ServiceName))

	if cfg.MetricsEnabled {
		// Same registry the cache counters registered on, so /metrics carries both.
		metrics := observability.NewMetrics(metricsRegistry)
		e.Use(metrics.Middleware())
		e.GET("/metrics", metrics.Handler())
	}
	e.Use(middleware.CORSWithConfig(middleware.CORSConfig{
		AllowOrigins: []string{cfg.FrontendURL},
		AllowMethods: []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodDelete, http.MethodOptions},
		AllowHeaders: []string{echo.HeaderOrigin, echo.HeaderContentType, echo.HeaderAuthorization},
	}))

	e.GET("/healthz", healthHandler(pool, listCache, proofStore))

	api := e.Group("/api/v1")

	// Public, unauthenticated guest surface (Constitution Principle VI).
	event.NewHandler(eventSvc).RegisterPublicRoutes(api)
	orderHandler := order.NewHandler(orderSvc, publicOrderSvc, log)
	orderHandler.RegisterPublicRoutes(api)
	paymentHandler := payment.NewHandler(paymentSvc, log).WithStreamCap(
		cfg.Throttle.StatusStream.Active(cfg.Throttle.Enabled),
		cfg.Throttle.StatusStream.MaxConns)
	// The gateway notification endpoint. Mounted on the Echo instance rather than
	// on `api` because its path is fixed by the gateway's dispatch code
	// (/v1.0/callback/exec) — versioning it under /api/v1 would simply put it
	// somewhere the gateway cannot reach.
	paymentHandler.RegisterCallbackRoute(e)
	// Live checkout status (SSE). It caps concurrent connections per IP itself,
	// so it mounts on the unthrottled group.
	paymentHandler.RegisterStatusStream(api)

	// Booking creates rows and holds quota for an hour, so it sits behind its
	// own per-IP limiter rather than sharing the unthrottled guest group.
	bookGroup := e.Group("/api/v1",
		rateLimit(cfg.Throttle.Book.Active(cfg.Throttle.Enabled),
			cfg.Throttle.Book.Rate, cfg.Throttle.Book.Burst, cfg.Throttle.IdleTTL))
	orderHandler.RegisterBookRoute(bookGroup)

	// The availability check in front of the Terms & Conditions gate (spec 013).
	// Its own group and its own budget — see availabilityRate.
	availabilityGroup := e.Group("/api/v1",
		rateLimit(cfg.Throttle.Availability.Active(cfg.Throttle.Enabled),
			cfg.Throttle.Availability.Rate, cfg.Throttle.Availability.Burst, cfg.Throttle.IdleTTL))
	orderHandler.RegisterAvailabilityRoute(availabilityGroup)

	// Free registration (spec 022). The submit deducts quota AND sends real mail
	// on an unauthenticated surface, so it gets its own per-IP budget rather
	// than sharing booking's — a registrant and a buyer should not be able to
	// throttle each other out.
	//
	// The group is constructed in BOTH modes: `rateLimit` substitutes a
	// pass-through when the switch is off rather than being skipped, so an
	// unmatched /api/v1 path answers identically either way (Principle IX).
	registerGroup := e.Group("/api/v1",
		rateLimit(cfg.Throttle.Register.Active(cfg.Throttle.Enabled),
			cfg.Throttle.Register.Rate, cfg.Throttle.Register.Burst, cfg.Throttle.IdleTTL))
	orderHandler.RegisterRegistrationRoute(registerGroup)
	// The form's prerequisites read rides the unthrottled guest group: it creates
	// nothing and sends nothing, and throttling it would refuse a guest reloading
	// the page they are trying to reach.
	orderHandler.RegisterRegistrationReadRoute(api)

	// The public ticket lookup and its per-IP limiter were removed with the
	// public ticket page (FR-140). There is no unauthenticated ticket route left
	// to enumerate, which is a stronger answer to FR-020 than throttling one.

	// Checkout opens a gateway session per call, so it sits behind a per-IP limit
	// rather than on the unthrottled read group.
	//
	// The group survives the withdrawal of the status-refresh and QR-refresh
	// routes because checkout still belongs in it — it was never empty of
	// outbound-cost endpoints.
	gatewayCalls := e.Group("/api/v1",
		rateLimit(cfg.Throttle.Checkout.Active(cfg.Throttle.Enabled),
			cfg.Throttle.Checkout.Rate, cfg.Throttle.Checkout.Burst, cfg.Throttle.IdleTTL))
	orderHandler.RegisterCheckoutRoutes(gatewayCalls)

	// The guest resend on the confirmation screen. Limited per order number, which
	// the handler reads from the body and hands to the cooldown itself — no
	// middleware and so no separate group, because the limit now has to answer
	// "how long?" as well as "may I?" (spec 012 FR-021j).
	//
	// rateLimitWindow doubles as the cooldown's idle-eviction period here, and it
	// must stay longer than the window itself: evicting a key mid-cooldown would
	// forgive it silently. Three minutes against sixty seconds.
	resendCooldown := httpx.NewDisabledCooldown()
	if cfg.Throttle.Resend.Active(cfg.Throttle.Enabled) {
		resendCooldown = httpx.NewCooldown(
			cfg.Throttle.Resend.Rate(), cfg.Throttle.Resend.Burst, cfg.Throttle.IdleTTL)
	}
	notification.NewHandler(notificationSvc).RegisterPublicRoutes(api, resendCooldown)

	// Abandoned orders release their seats without anyone opening the page.
	sweeper := payment.NewSweeper(paymentSvc, cfg.PaymentSweepInterval)
	sweepCtx, stopSweeper := context.WithCancel(context.Background())
	defer stopSweeper()
	go sweeper.Run(sweepCtx)
	log.Info("payment expiry sweeper started", "interval", cfg.PaymentSweepInterval.String())

	// Expired sessions already fail to resolve; this only reclaims the rows.
	sessionSweeper := auth.NewSweeper(authSvc, cfg.SessionSweepInterval)
	go sessionSweeper.Run(sweepCtx)
	log.Info("session sweeper started", "interval", cfg.SessionSweepInterval.String())

	// Staff sign-in (spec 027 FR-032, Principle IX). Before this it had NO
	// limit of any kind — the one unauthenticated surface in the API that could
	// be hammered for free.
	//
	// TWO guards, because they stop different attacks and neither substitutes
	// for the other. The rate limit is per client address, so one address
	// cannot sweep many accounts. The lockout is per identifier, so many
	// addresses cannot converge on one account — which is the shape that
	// matters against a 6-digit PIN.
	//
	// Both are constructed in either mode: `rateLimit` substitutes a
	// pass-through when the switch is off, and a disabled Lockout locks nobody,
	// so an unmatched path answers identically with the switches either way.
	staffLockout := auth.NewLockout(0, 0)
	if cfg.Throttle.Lockout.Active(cfg.Throttle.Enabled) {
		staffLockout = auth.NewLockout(cfg.Throttle.Lockout.Threshold, cfg.Throttle.Lockout.Window)
	}
	staffSignIn := e.Group("/api/v1",
		rateLimit(cfg.Throttle.StaffLogin.Active(cfg.Throttle.Enabled),
			cfg.Throttle.StaffLogin.Rate, cfg.Throttle.StaffLogin.Burst, cfg.Throttle.IdleTTL),
		auth.GuardSignIn(staffLockout))

	// Sign-in: the one staff route reachable without a credential, because it
	// is what issues the credential every other one requires. It is deliberately
	// NOT a seeded permission — a permission row would put it behind the
	// authorization middleware, which fails closed, and nobody could ever sign
	// in to obtain the session that check needs.
	authHandler := auth.NewHandler(authSvc)
	authHandler.RegisterPublicRoutes(staffSignIn)

	// Every authenticated staff surface passes through ONE Authenticate +
	// Authorize pair. Authenticate resolves the session into an actor;
	// Authorize matches the request's method and Echo route PATTERN against
	// what that actor's role holds.
	//
	// A route with no seeded permission is therefore unreachable rather than
	// open — for everyone, including a Super Admin. That is the safe direction,
	// and cmd/api/permissions_test.go is what turns a forgotten seed into a
	// build failure instead of a runtime mystery.
	staffAuth := []echo.MiddlewareFunc{
		auth.Authenticate(authSessions, authTokens, authRoutes, log),
		auth.Authorize(log),
	}

	// What any signed-in user may do to their own account, whatever their role.
	// Named rather than inline because cmd/api/permissions_test.go derives which
	// routes are permissioned from THESE variable names — the guard reads what
	// is actually mounted here rather than guessing from a path shape.
	staffAPI := e.Group("/api/v1", staffAuth...)
	authHandler.RegisterAuthenticatedRoutes(staffAPI)

	// The points domain's operator surfaces. `tenantAPI` carries no prefix of
	// its own — the handler registers full `/tenant/...` paths — because a till
	// and a booth are different route groups that will not share one.
	pointsRepo := points.NewRepository(pool)
	pointsSvc := points.NewService(
		pool, pointsRepo, pointsTicketsAdapter{tickets: ticketSvc},
		pointsRankingAdapter{ranking: rankingCache}, log)
	// Mounted on the NAMED staffAPI group, not an inline e.Group with the same
	// arguments. cmd/api/permissions_test.go derives which routes are
	// permissioned from these variable names, so an inline group is invisible
	// to it — the routes would work and the seeder guard would not check them.
	pointsSvc.WithProofs(proofStore)
	// The visitor leaderboard resolves published events by id (spec 029).
	pointsSvc.WithEvents(pointsEventAdapter{events: eventSvc})
	// A prefix change re-stamps every default visitor handle at the event and
	// then wakes the boards (spec 029 FR-037, FR-038). Both halves live in other
	// domains, so the event service reaches them through interfaces this root
	// satisfies.
	eventSvc.WithHandleReissuer(orderHandleReissuerAdapter{orders: orderRepo}).
		WithLeaderboardNotifier(leaderboardNotifierAdapter{points: pointsSvc})
	// An admission puts the visitor on the leaderboard at zero (spec 029 FR-008,
	// Constitution v9.0.0). The ticket domain only says that it happened; the
	// signal is optional to it, so without this line admission is unchanged and
	// the ledger path still lists them — only a cached board would lag.
	ticketSvc.WithAdmissionNotifier(pointsAdmissionAdapter{tickets: ticketSvc, points: pointsSvc, log: log})
	// Unset VISITOR_TOKEN_SECRET leaves identification unavailable while the
	// public board still renders (research R3).
	pointsSvc.WithVisitorTokens(points.NewVisitorTokens(cfg.VisitorTokenSecret))
	// Manjo's own account on the visitor mission (spec 029 FR-080). The event's
	// half of that pair is a row its organiser marks; this half is the same at
	// every event, so it arrives from the environment with a working default.
	pointsSvc.WithPlatform(points.Platform{
		Name:      cfg.PlatformName,
		Instagram: cfg.PlatformInstagram,
	})
	// How far behind the cached ranking runs, and how often it disagrees with
	// the ledger. Principle VII makes the cache fail-open, which means a
	// projection that has stopped tracking is invisible from every surface a
	// person looks at — these are what make it visible.
	//
	// A nil registry means metrics are switched off; NewPointsMetrics skips
	// registration and the instruments become no-ops, so this needs no branch.
	var pointsReg prometheus.Registerer
	if metricsRegistry != nil {
		pointsReg = metricsRegistry
	}
	pointsSvc.WithTelemetry(observability.NewPointsMetrics(pointsReg))
	// The event's banner and logo: an event feature whose metadata lives in the
	// points domain's `uploads` table. Principle II is why this is an adapter.
	eventSvc.WithBrandAssets(
		eventBrandAssetsAdapter{repo: pointsRepo, svc: pointsSvc}, proofStore, eventBrandLinks)
	// The same brand logo, on the buyer's DOCUMENTS (spec 031 FR-009). Wired
	// here rather than in NewService because `pointsRepo` does not exist yet at
	// that point — the same late-wiring every other With… above uses, and well
	// before any request is served.
	notificationSvc.WithEventLogos(
		notificationEventLogoAdapter{repo: pointsRepo, store: proofStore})
	// FR-074: a new event's point configuration is seeded in the same
	// transaction that creates it, so no read has to handle a missing row.
	eventSvc.WithPointsSeeder(pointsRepo)

	// Abandoned upload intents leave a row and, if the browser got as far as the
	// PUT, an object. `ref_id IS NULL` hides them from every surface, so nothing
	// else would ever notice them accumulating. Shares sweepCtx with the payment
	// sweeper: both stop at the same point in shutdown.
	uploadSweeper := points.NewSweeper(pointsSvc, cfg.UploadSweepInterval, cfg.UploadOrphanAge)
	go uploadSweeper.Run(sweepCtx)
	log.Info("orphan upload sweeper started",
		"interval", cfg.UploadSweepInterval.String(),
		"orphan_age", cfg.UploadOrphanAge.String())
	// The verification worker (FR-156). A second sweeper rather than more work
	// inside the first: an object that has landed should be checked within a
	// minute, while the orphan sweep runs on an hours-long retention window, and
	// one interval cannot be right for both. Same sweepCtx, same shutdown point.
	scanSweeper := points.NewScanSweeper(pointsSvc, cfg.UploadScanInterval)
	go scanSweeper.Run(sweepCtx)
	log.Info("upload scan worker started",
		"interval", cfg.UploadScanInterval.String())

	pointsHandler := points.NewHandler(pointsSvc, proofStore, pointsActor).
		WithObjectEvents(cfg.ObjectEventToken).
		// A held-open staff stream re-asks whether its sign-in is still good
		// (spec 030). Without it, a stream authorised at connect keeps sending
		// after a sign-out or a revocation.
		WithSessionCheck(streamSessionCheck(authSessions))
	// Mounted on the Echo instance, outside every group: the caller is the
	// object store, which has no user session and reaches an absolute path it
	// was configured with — the same shape as the payment gateway's callback.
	pointsHandler.RegisterObjectEventRoute(e)
	if cfg.ObjectEventToken == "" {
		// Warn, not fatal. The API must still start — no guest path touches the
		// store — but an upload that lands and is never verified is worth
		// saying out loud rather than discovering from an empty queue.
		log.Warn("object store notifications will be refused: " +
			"set OBJECTSTORE_EVENT_TOKEN to enable upload verification")
	}
	pointsHandler.RegisterTenantRoutes(staffAPI)
	pointsHandler.RegisterBoothRoutes(staffAPI)
	pointsHandler.RegisterAdminRoutes(staffAPI)
	pointsHandler.RegisterLedgerRoutes(staffAPI)
	pointsHandler.RegisterLeaderboardRoutes(staffAPI)
	// Story Management (spec 029 US4). The Admin's event comes from their
	// credential; the Super Admin's set is mounted on `adminAPI` below.
	pointsHandler.RegisterStoryManagementRoutes(staffAPI)
	// FR-041's remedy for the rename exposure: staff return a visitor to their
	// own automatic handle. The event comes from the credential here, and from
	// the path on the Super Admin's route below.
	pointsHandler.RegisterUsernameResetRoute(staffAPI)

	// The visitor leaderboard's public board and its live stream (spec 029).
	// On the public `api` group: reading the board needs no identity. The stream
	// caps open connections per address itself.
	pointsHandler.WithBoardStreamCap(
		cfg.Throttle.LeaderboardStream.Active(cfg.Throttle.Enabled),
		cfg.Throttle.LeaderboardStream.MaxConns).
		RegisterPublicBoardRoutes(api)
	// Identification answers whether an email holds a ticket here, which is
	// worth enumerating — so it has its own per-address budget (research R17).
	// The group exists in both modes; `rateLimit` passes through when off.
	visitorIdentifyGroup := e.Group("/api/v1",
		rateLimit(cfg.Throttle.VisitorIdentify.Active(cfg.Throttle.Enabled),
			cfg.Throttle.VisitorIdentify.Rate, cfg.Throttle.VisitorIdentify.Burst, cfg.Throttle.IdleTTL))
	pointsHandler.RegisterVisitorIdentifyRoute(visitorIdentifyGroup)
	// The recognised standing reads one visitor's own figures behind their
	// token, so it rides the unthrottled public group like the board.
	pointsHandler.RegisterVisitorStandingRoute(api)
	// The story mission WRITES — it mints object-store credentials and credits
	// points on an unverified claim — so it carries its own budget (FR-058's
	// daily cap is the other, and lives in the database).
	visitorSubmitGroup := e.Group("/api/v1",
		rateLimit(cfg.Throttle.VisitorSubmit.Active(cfg.Throttle.Enabled),
			cfg.Throttle.VisitorSubmit.Rate, cfg.Throttle.VisitorSubmit.Burst, cfg.Throttle.IdleTTL))
	pointsHandler.RegisterVisitorStoryRoutes(visitorSubmitGroup)
	// Change Username is a write whose result every other visitor sees, so it
	// carries its own per-address budget (research R17).
	visitorUsernameGroup := e.Group("/api/v1",
		rateLimit(cfg.Throttle.VisitorUsername.Active(cfg.Throttle.Enabled),
			cfg.Throttle.VisitorUsername.Rate, cfg.Throttle.VisitorUsername.Burst, cfg.Throttle.IdleTTL))
	pointsHandler.RegisterVisitorUsernameRoute(visitorUsernameGroup)

	// The organisation screens show accumulated points, which the ledger owns.
	// Attached here rather than passed to auth.NewService because the points
	// service is built from the same pool later than the auth one, and
	// threading it through the constructor would force an ordering neither
	// requires. `auth` sees only the interface (Principle II).
	authSvc.WithPoints(orgPointsAdapter{points: pointsSvc})
	authHandler.RegisterAdminRoutes(staffAPI)
	authHandler.RegisterUserRoutes(staffAPI)

	// The console, relocated from /api/v1/admin to /api/v1/super-admin (FR-038).
	// The prefix lives HERE and nowhere else: the handlers below register bare
	// paths, so moving the console again is this one line.
	//
	// It is /super-admin rather than /admin because today's administrator IS
	// the Super Admin — unscoped, across every event. The event-scoped Admin
	// role gets /api/v1/admin, and its routes are a different, smaller set.
	adminAPI := e.Group("/api/v1/super-admin", staffAuth...)
	// The actor resolver is supplied HERE, in the composition root, because it is
	// the one package allowed to see every domain (Principle I). The event domain
	// cannot read admin claims itself: they live behind an unexported context key
	// in internal/admin, and importing that would violate Principle II and fail
	// cmd/api/architecture_test.go.
	eventAdminHandler := event.NewHandler(eventSvc).WithActor(func(c echo.Context) *string {
		actor, ok := auth.ActorFrom(c)
		if !ok {
			return nil
		}
		id := actor.UserID.String()
		return &id
	})
	// The Super Admin's own user-management surface: creating an Admin, which is
	// reserved to this role (FR-042), and the unscoped deactivation of FR-043.
	authHandler.RegisterSuperAdminUserRoutes(adminAPI)
	pointsHandler.RegisterReconcileRoutes(adminAPI)
	pointsHandler.RegisterSuperAdminStoryRoutes(adminAPI)
	pointsHandler.RegisterSuperAdminUsernameResetRoute(adminAPI)
	pointsHandler.RegisterSuperAdminLeaderboardRoutes(adminAPI)
	eventAdminHandler.RegisterAdminRoutes(adminAPI)
	// The brand colour is an EVENT write reached from the ADMIN surface: the
	// event comes from the session, never the URL, which is what makes another
	// event's branding unaddressable.
	brandActor := func(c echo.Context) (uuid.UUID, uuid.UUID, bool) {
		actor, ok := auth.ActorFrom(c)
		if !ok || actor.EventID == nil {
			return uuid.Nil, uuid.Nil, false
		}
		return *actor.EventID, actor.UserID, true
	}
	// The acting USER alone, for the surfaces that take their event from the URL.
	brandUploader := func(c echo.Context) (uuid.UUID, bool) {
		actor, ok := auth.ActorFrom(c)
		if !ok {
			return uuid.Nil, false
		}
		return actor.UserID, true
	}
	eventAdminHandler.RegisterBrandRoutes(staffAPI, brandActor)
	// The banner and the logo, beside the colour and on the same actor.
	eventAdminHandler.RegisterAssetRoutes(staffAPI, brandActor)
	// The SAME two writes for a Super Admin, on `adminAPI`, taking the event from
	// the PATH instead of the session (spec 027 FR-252, FR-253).
	//
	// A SECOND MOUNT POINT rather than a widening of the one above: the Admin's
	// reads their event from the session, which is what stops that workspace
	// addressing another event's branding. Until this existed the Super Admin
	// could upload NEITHER kind — their only brand route sets the colour — so
	// the event form's banner dropzone had nothing behind it on the workspace
	// that creates events.
	//
	// IT TAKES `brandUploader`, NOT `brandActor`. A Super Admin administers no
	// event, so `brandActor` reports not-ok and hands back nil UUIDs — and
	// `uploads.created_by` is a foreign key, so minting with that nil id failed
	// at the database with a constraint violation rather than anywhere near the
	// missing session. Found by the acceptance suite, 2026-09-12.
	eventAdminHandler.RegisterSuperAdminAssetRoutes(adminAPI, brandUploader)
	// The event Admin's own event-management surface (spec 027 FR-230, FR-232).
	// The SAME handlers the Super Admin's registration above mounts; what
	// differs is that the event is forced from the session rather than named by
	// the caller. Create and delete are deliberately not among them (FR-229).
	eventAdminHandler.RegisterAdminEventRoutes(staffAPI, brandActor)
	eventAdminHandler.RegisterSuperAdminBrandRoutes(adminAPI)

	// CMS content surface (spec 008 US4): terms + content blocks, same JWT group.
	eventAdminHandler.RegisterAdminContentRoutes(adminAPI)
	// Social surface (spec 024): the platform master read plus per-event link CRUD.
	//
	// NOTE: no startup-refresh wiring is added for the platform master. The
	// existing rc.Invalidate(startupCtx, cache.Master()) above already bumps
	// gen:master, and Master() carries no id, so the new family is orphaned by
	// that one INCR. A second Invalidate — or a second scope — would discard the
	// event catalogue and every admin order list on every boot.
	eventAdminHandler.RegisterAdminSocialRoutes(adminAPI)
	event.NewHandler(eventSvc).RegisterPackageRoutes(adminAPI)
	// Two mount points, one handler (spec 027 FR-228). The Super Admin's routes
	// carry the GLOBAL fee surface and the cross-event lists; /admin/fees takes
	// its event from the session through `orderActor`, so an event Admin can
	// never address another event's fees — there is no parameter to try.
	orderAdminHandler := order.NewAdminHandler(adminOrderSvc).WithActor(orderActor)
	orderAdminHandler.RegisterAdminRoutes(adminAPI)
	orderAdminHandler.RegisterEventScopedFeeRoutes(staffAPI)
	orderAdminHandler.RegisterEventScopedListRoutes(staffAPI)
	// WHO admits, on BOTH admission routes (spec 027 FR-268).
	//
	// Two resolvers rather than one, because the two routes need different
	// things: the gate is scoped to its own event and must refuse an account
	// bound to none, while the Super Admin is bound to no event by definition and
	// must not be refused for it. One resolver serving both would have to make
	// the event optional, and then the gate's scoping would depend on a nil
	// check nobody is watching.
	//
	// BOTH ARE WIRED HERE, DELIBERATELY AND TOGETHER. Wiring only the gate leaves
	// every Super Admin admission recording no scanner — a hyphen in the
	// Attendance Overview's Scanner column, indistinguishable from a ticket
	// admitted before the column existed, and invisible to any test that drives
	// only the gate.
	ticketHandler := ticket.NewHandler(ticketSvc).WithAdmitter(func(c echo.Context) (uuid.UUID, bool) {
		actor, ok := auth.ActorFrom(c)
		if !ok {
			return uuid.Nil, false
		}
		return actor.UserID, true
	})
	ticketHandler.RegisterAdminRoutes(adminAPI)
	// The gate keeper admits for their OWN event; the Super Admin's console
	// above stays cross-event and unchanged (FR-142).
	ticketHandler.RegisterGateRoutes(staffAPI, func(c echo.Context) (uuid.UUID, uuid.UUID, bool) {
		actor, ok := auth.ActorFrom(c)
		if !ok || actor.EventID == nil {
			return uuid.Nil, uuid.Nil, false
		}
		return *actor.EventID, actor.UserID, true
	})
	notification.NewHandler(notificationSvc).RegisterAdminRoutes(adminAPI)
	// The two order-scoped read views (spec 012 US6). Reads only: a payment whose
	// notification was lost is recovered by asking the gateway to resend it, and
	// these are what an operator checks first — the order's notification history,
	// and what it holds against what remains.
	paymentHandler.RegisterAdminRoutes(adminAPI)

	adminAPI.POST("/cache/refresh", cacheRefreshHandler(listCache, log))

	reportThrottleConfig(log, cfg)

	// --- Serve, then drain ------------------------------------------------

	serverErr := make(chan error, 1)
	go func() {
		log.Info("http server listening", "port", cfg.AppPort)
		if err := e.Start(":" + cfg.AppPort); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErr <- err
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)

	select {
	case err := <-serverErr:
		return err
	case sig := <-stop:
		log.Info("shutdown signal received", "signal", sig.String())
	}

	shutdownCtx, cancelShutdown := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancelShutdown()

	if err := e.Shutdown(shutdownCtx); err != nil {
		return err
	}

	// Stop sweeping before draining: a sweep starting now would only be cut off
	// mid-transaction.
	stopSweeper()

	// Post-payment work runs off the request path, so draining the HTTP server is
	// not enough: wait for any in-flight ticket generation and email delivery
	// before the process exits.
	log.Info("waiting for in-flight post-payment work")
	paymentSvc.WaitForFulfillment()

	// Free registration fulfils off the request path too, and its goroutine is
	// tracked separately because it is dispatched by a different domain. A
	// registration accepted moments before SIGTERM must still issue and deliver.
	log.Info("waiting for in-flight registration fulfilment")
	orderSvc.WaitForRegistrationFulfillment()

	// Flush buffered spans last: shutting the exporter down earlier would drop
	// the traces for the requests just drained.
	if err := shutdownTracing(shutdownCtx); err != nil {
		log.Error("could not flush traces on shutdown", "error", err.Error())
	}

	log.Info("shutdown complete")
	return nil
}
