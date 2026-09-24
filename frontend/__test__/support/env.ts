/// <reference types="node" />
// Editors resolve this file through an INFERRED project, not through
// tsconfig.e2e.json: `tsconfig.json` excludes the suite, and tsserver only
// auto-discovers configurations named `tsconfig.json`. Without this line the
// editor has no `@types/node` here and reports `process`, `node:path` and
// `import.meta.dirname` as errors while `tsc -p tsconfig.e2e.json` stays green.

import type {
  PlaywrightTestArgs,
  PlaywrightTestOptions,
  PlaywrightWorkerArgs,
  PlaywrightWorkerOptions,
  TestFixture,
} from "@playwright/test";

/** Everything a test-scoped fixture may depend on; this one depends on none of it. */
type PlaywrightFixtures = PlaywrightTestArgs &
  PlaywrightTestOptions &
  PlaywrightWorkerArgs &
  PlaywrightWorkerOptions;

/**
 * Every knob the UAT run needs, in one place, with defaults that match a stock
 * `docker compose up` plus the two dev servers.
 *
 * Nothing here is a secret: this suite only ever points at a disposable local
 * stack, and it TRUNCATEs the database it connects to. That is also why
 * DATABASE_URL has no production-shaped default — see assertDisposableDatabase.
 */

import path from "node:path";

/**
 * Which stack this run drives.
 *
 *   local (default) — the disposable stack this file's defaults describe. The
 *                     suite owns it: it starts the servers and TRUNCATEs the
 *                     database between tests.
 *   uat             — a deployed environment. The suite owns nothing there: no
 *                     database, no server lifecycle, and data it creates lives
 *                     alongside real data. See uat/ and support/uat.ts.
 *
 * The two profiles read different files precisely so that pointing one at the
 * other's stack takes a deliberate act rather than an edited line.
 */
export type Target = "local" | "uat";

const target = (process.env.E2E_TARGET ?? "local").trim().toLowerCase();
if (target !== "local" && target !== "uat") {
  throw new Error(`E2E_TARGET must be "local" or "uat", got "${target}".`);
}
const remote = target === "uat";

/**
 * An optional env file fills in whatever the shell did not set. Node's own
 * loader leaves existing process.env entries alone, so precedence is
 * shell > file > the defaults below — `E2E_SLOW_MO=500 playwright test` still
 * wins over a file that says otherwise.
 *
 * Resolved against this file rather than the cwd so it is found no matter where
 * the runner was invoked from — which now matters more, since the suite is
 * launched from the frontend root rather than from this directory. Absent file
 * is not an error for the local profile, whose defaults already describe a
 * stock local stack; the uat profile has no defaults to fall back on and fails
 * on the first missing value instead.
 *
 * `import.meta.dirname` rather than the working directory (frontend-architecture-refactor
 * FR-038c-iii). This was `__dirname` while the shared package was CommonJS;
 * the package now declares `"type": "module"`, so Node loads this file as an
 * ES module and `__dirname` is not defined in that scope. Both spellings are
 * file-relative, so the property this resolution exists for is unchanged —
 * only the spelling is.
 *
 * Two levels up, not one, and named `.env.e2e*` rather than `.env*` (frontend-architecture-refactor
 * FR-038c-ii): these files sit at the frontend root now, beside the
 * application's own, so they carry a distinguishing suffix instead of relying
 * on a directory to tell them apart. The suffix is deliberately not a NODE_ENV
 * value — Next.js auto-loads `.env.<NODE_ENV>`, and `.env.test` would feed the
 * suite's stack settings straight into `next dev`.
 */
try {
  process.loadEnvFile(
    path.join(
      import.meta.dirname,
      "..",
      "..",
      remote ? ".env.e2e.uat" : ".env.e2e",
    ),
  );
} catch {
  // No file — the local defaults stand, and `required` speaks for the uat profile.
}

function env(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
}

/**
 * A value the uat profile cannot invent. There is no sensible default for
 * "which deployment" or "what is its callback token", and a wrong guess would
 * point a browser at localhost and report the deployment healthy.
 */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(
      `${name} must be set for E2E_TARGET=uat. Copy .env.uat.example to .env.uat and fill it in.`,
    );
  }
  return value;
}

/** Required against a deployment, defaulted against the local stack. */
function targeted(name: string, localFallback: string): string {
  return remote ? required(name) : env(name, localFallback);
}

export const config = {
  /** "local" | "uat" — see Target above. */
  target: target as Target,
  /** True when this run drives a deployment it does not own. */
  remote,

  /** Where the browser goes. */
  frontendURL: targeted("E2E_FRONTEND_URL", "http://localhost:3100"),
  /** Where the API answers, including the /api/v1 prefix. */
  apiURL: targeted("E2E_API_URL", "http://localhost:8100/api/v1"),
  /** Same host without the prefix, for /healthz and /metrics. */
  apiRootURL: targeted("E2E_API_ROOT_URL", "http://localhost:8100"),
  /** The Manjo gateway stub this run drives payment through. */
  gatewayStubURL: env("E2E_GATEWAY_URL", "http://localhost:8101"),

  /**
   * Empty on the uat profile, and deliberately not overridable there: the suite
   * has no database access to a deployment, and support/db.ts refuses to open a
   * pool at all. Every uat assertion goes through the API.
   */
  databaseURL: remote
    ? ""
    : env(
        "E2E_DATABASE_URL",
        "postgres://ticketing:ticketing@localhost:5433/ticketing?sslmode=disable",
      ),
  /**
   * The read cache, on database 2 — NOT the development stack's 0.
   *
   * ───────────────────────────────────────────────────────────────────────────
   * THE RIG AND THE DEVELOPMENT API MUST NOT SHARE A CACHE DATABASE. They did
   * until 2026-09-23: both used `localhost:6380/0`, cache keys carry no
   * per-database prefix, and the two APIs sit on different PostgreSQL databases
   * (`ticketing_test` and `ticketing`). So a run cached ITS event list under the
   * very key the development console then read, and a console with five
   * published events showed "All events 0" and an empty table.
   *
   * It is worse than a stale read: a spec that calls `flushCache` issues a
   * FLUSHDB, which wiped the development cache and its generation counters
   * mid-session. A separate number on the same server is all the isolation
   * needed — the default server has sixteen.
   * ───────────────────────────────────────────────────────────────────────────
   */
  redisURL: remote ? "" : env("E2E_REDIS_URL", "redis://localhost:6380/2"),

  /**
   * The leaderboard's own database, on the SAME server and a different number.
   *
   * Separated for the reason the API refuses to start without it: db0 is
   * disposable and db1 is not. The rig has to carry the split too, or the API
   * would fall back to its `localhost:6379/1` default — a port nothing listens
   * on here — and every ranking read would quietly serve from the ledger
   * instead, which is the one path these specs are trying to exercise.
   *
   * Database 3, beside the read cache's 2 and for the same reason: the
   * development API keeps ITS ranking in 1, and a run has no business writing
   * into the ranking a developer is looking at.
   */
  redisRankingURL: remote
    ? ""
    : env("E2E_REDIS_RANKING_URL", "redis://localhost:6380/3"),

  /**
   * Mailpit's REST API, where the delivered ticket email is read back.
   *
   * The suite used to assert delivery only through orders.email_sent, which says
   * a send succeeded and nothing about what was sent. "Exactly two attachments"
   * (spec 016 FR-001) is not observable that way, so the specs that assert on the
   * message itself require Mailpit to actually be up — see mail.ts.
   */
  mailpitURL: env("E2E_MAILPIT_URL", "http://localhost:8025"),

  /**
   * The bearer token inbound notifications must present, which must match the
   * API's PG_CALLBACK_TOKEN.
   *
   * Manjo notifications carry no signature, no digest, and no field that could
   * authenticate them — the token is the entire mechanism (see VerifyWebhook in
   * `internal/payment/manjo.go`). So this is the whole of what the suite needs
   * to impersonate the gateway, and presenting the wrong one is how the
   * rejection path gets proven.
   *
   * Against a deployment this is a real secret and has no default: it must be
   * the deployment's own PG_CALLBACK_TOKEN, or settlement cannot be driven at
   * all. Locally it is a fixture value that playwright.config.ts hands to the
   * API it starts, so both sides agree by construction.
   */
  pgCallbackToken: targeted("E2E_PG_CALLBACK_TOKEN", "uat-e2e-callback-token"),

  /**
   * The vestigial key pair. The gateway sends these in the session-open body as
   * `ac.cr.{client_id,client_secret}` and Manjo checks only that they are
   * present, so they grant nothing and the stub does not inspect them. They
   * exist here so the request the stub receives is shaped like the real one.
   */
  pgServerKey: env("E2E_PG_SERVER_KEY", "uat-e2e-server-key"),
  pgClientKey: env("E2E_PG_CLIENT_KEY", "uat-e2e-client-key"),
  jwtSecret: env("E2E_JWT_SECRET", "uat-e2e-jwt-secret-long-enough-for-hs256"),
  // Signs visitor tokens (spec 029 research R3). At least 32 bytes, or the API
  // refuses to start; a fixed value keeps a token minted by one scenario valid
  // for the next run's API process.
  visitorTokenSecret: env(
    "E2E_VISITOR_TOKEN_SECRET",
    "e2e-visitor-token-secret-long-enough-for-hs256",
  ),

  admin: {
    /**
     * What the Super Admin TYPES to sign in (spec 027 FR-007/FR-016, 2026-09-08).
     *
     * Every role signs in by username now, Super Admin included — the email
     * below is contact information and authenticates nothing (A-19). The
     * default is the local part of the default email, which is exactly what
     * migration 000033 mints for an account that predates the change (FR-012),
     * so a database seeded either way lands on the same name.
     */
    username: targeted("E2E_ADMIN_USERNAME", "uat"),
    email: targeted("E2E_ADMIN_EMAIL", "uat@example.com"),
    password: targeted("E2E_ADMIN_PASSWORD", "uat-password-2026"),
    /**
     * bcrypt of the password above, generated once with golang.org/x/crypto/bcrypt
     * at the default cost. Precomputed so seeding needs no bcrypt dependency and
     * no Go toolchain at test time. Regenerate if the password changes.
     *
     * Local only: it exists to seed the admin row. A deployment's admin already
     * exists and is signed in to, never created, so the uat profile leaves this
     * empty rather than inviting someone to paste a hash it would never use.
     */
    passwordHash: remote
      ? ""
      : env(
          "E2E_ADMIN_PASSWORD_HASH",
          "$2a$10$CgCyUAfad.aCAZ4LTyZL1..x1ptoMhQ3GpEMnyy.BKDzV/aFMYVpu",
        ),
  },

  /** Whether this run expects the Redis cache to be on. */
  cacheEnabled: env("E2E_CACHE_ENABLED", "true") === "true",

  /**
   * Whether this run expects the main API to RENEW staff sessions (spec 030).
   *
   * A session slides: using it pushes its end to now + the configured lifetime.
   * The rig also sets the update age to zero, so every request renews and a
   * scenario can observe sliding without waiting out the shipped 24h throttle.
   *
   * ON by default, because that is the behaviour the refresh spec exists to
   * prove. The SHIPPED default is off, and `api-throttle` on 8102 is left
   * unconfigured, so an unconfigured instance is exercised on every run.
   *
   * `E2E_STAFF_REFRESH_ENABLED=false` is the maintainer's second full run and
   * what verifies SC-002: with refresh off, using a session does not move its
   * end and sign-in behaves exactly as it did before this feature. The variable
   * KEEPS its name across the model change, so nothing outside spec 030 has to
   * move.
   *
   * Scenarios detect the mode from the API's own sign-in response rather than
   * from this flag, so a UAT run against a remote deployment reads the truth.
   */
  staffRefreshEnabled: env("E2E_STAFF_REFRESH_ENABLED", "true") === "true",

  /**
   * Whether this run expects request throttling to be on (Constitution
   * Principle IX). The suite MUST pass either way; scenarios whose entire
   * subject is a throttle refusal skip themselves when this is false, exactly
   * as the cache-refresh specs skip when the cache is off.
   *
   * This is the RUN MODE, and it governs the throttle rig on 8102 — the
   * instance whose whole purpose is to be throttled. Whether the MAIN API
   * throttles is a separate question with a separate default; see below.
   */
  rateLimitEnabled: env("E2E_RATE_LIMIT_ENABLED", "true") === "true",

  /**
   * Whether the MAIN api (8100) throttles. **Off by default.**
   *
   * ───────────────────────────────────────────────────────────────────────────
   * This was on, and turning it off is a deliberate trade recorded here rather
   * than made quietly.
   *
   * WHAT IS LOST: the main API used to carry the shipped thresholds so the
   * guest journey ran against what actually ships. That is a real property.
   *
   * WHY IT GOES ANYWAY: it was already most of the way gone. Every request in a
   * local run arrives from ONE address, so ~200 specs share one allowance and
   * drain each other's buckets — which is why `admin-console.spec.ts` and
   * `cache-refresh.spec.ts` each grew a `retryOn429` helper and
   * `free-registration.spec.ts` carries a comment about unrelated assertions
   * intermittently getting a 429. A suite that retries past its refusals is not
   * proving the thresholds admit honest traffic; it is proving it can outlast
   * them. The property was theatre, and it cost flakiness in exchange.
   *
   * WHERE THE PROPERTY ACTUALLY LIVES NOW: the rig on 8102 exercises the
   * limiter, the per-surface switch and the master switch; the shipped
   * thresholds themselves are asserted in the Go tier, where a threshold can be
   * checked without 200 scenarios sharing a bucket.
   *
   * TURN IT BACK ON with `E2E_MAIN_RATE_LIMIT_ENABLED=true` when the question
   * is specifically "do the shipped numbers refuse a real journey".
   * ───────────────────────────────────────────────────────────────────────────
   */
  mainRateLimitEnabled: env("E2E_MAIN_RATE_LIMIT_ENABLED", "false") === "true",

  /**
   * Whether to serve the frontend from `next dev` instead of a production build
   * (frontend-architecture-refactor FR-038g-ii).
   *
   * OFF by default, for every invocation including the debug and headed ones.
   * The gate runs against what ships (FR-005k); this exists because iterating on
   * one spec while editing the component under it is the single task a
   * rebuild-every-run default serves badly.
   *
   * A run in this mode is an ITERATION AID, not the acceptance gate. It is not
   * evidence for FR-038e or FR-005k, which is why the mode is printed at
   * start-up rather than left for someone to infer from a report.
   */
  devServer: env("E2E_DEV_SERVER", "false") === "true",

  /**
   * Where the suite's own production build goes — inside `__test__/`, never the
   * application's `.next` (FR-038g-iii). Read by `next.config.ts` for both the
   * build and the start.
   */
  distDir: env("E2E_DIST_DIR", "__test__/.next-e2e"),

  /**
   * Port of the second API instance, which runs with deliberately tiny
   * thresholds so throttle scenarios can trip a limit in a second or two.
   *
   * It exists because throttle state is keyed per client and lives in one
   * process's memory. Draining a bucket on the main API would refuse unrelated
   * scenarios for as long as it took to refill — flakiness injected straight
   * into the acceptance gate.
   *
   * Its isolation is by PROCESS, and that is still the right choice here even
   * though spec files now carry distinct identities (CLIENT_SUBNETS,
   * FR-038g-i): two of this rig's scenarios rotate `X-Forwarded-For` as their
   * subject, so isolation by identity is exactly what they must not have.
   */
  throttleApiURL: env("E2E_THROTTLE_API_URL", "http://127.0.0.1:8102"),

  /**
   * Milliseconds to pause before every browser operation, so a headed run is
   * watchable at human speed. 0 (the default) is full speed; the timeouts in
   * playwright.config.ts scale with this so a slow run does not time out.
   */
  slowMo: Math.max(0, Number(env("E2E_SLOW_MO", "0")) || 0),

  /**
   * Set when the suite starts the servers itself (the default locally).
   *
   * Forced off against a deployment: those servers are already running and are
   * not this runner's to own.
   */
  manageServers: !remote && env("E2E_MANAGE_SERVERS", "true") === "true",

  /**
   * Prefix for every event, ticket type and buyer this run creates on a
   * deployment, so its residue is identifiable at a glance and greppable later.
   * Only the uat profile uses it — locally the database is emptied instead.
   */
  uatPrefix: env("E2E_UAT_PREFIX", "uat-e2e"),
} as const;

/**
 * One client address per TEST (frontend-architecture-refactor FR-038g-i).
 *
 * ───────────────────────────────────────────────────────────────────────────────
 * Throttle state is keyed per client and lives in one process's memory. Until
 * this existed, every request in a local run arrived from the same address, so
 * the whole suite drew on ONE allowance and a scenario could be refused because
 * an unrelated one had spent it.
 *
 * A development server hid this by being slow. Against a production build it is
 * plainly visible: "Too many attempts. Please wait a moment and try again."
 * rendered in `guest-purchase.spec.ts`, in a scenario about callback tokens.
 *
 * PER TEST, NOT PER FILE — and that distinction was established by measurement,
 * not taste. Per-file identity was implemented first and changed nothing,
 * because the pooling is WITHIN a file: checkout ships at burst 3, rate 0.2/s
 * (one token per five seconds), every scenario in the guest file performs a
 * checkout, and those scenarios finish in one to three seconds. The fourth
 * scenario inside fifteen seconds is refused no matter which single address the
 * file presents. One address per test puts each scenario's one checkout well
 * inside a burst of 3.
 *
 * THE ADDRESS MUST BE PUBLIC. Echo's `ExtractIPFromXFFHeader` treats loopback,
 * link-local and RFC1918 private ranges as proxy hops and walks past them — so
 * a `10.x` or `192.168.x` identity would be skipped and every test would
 * collapse back onto the connection's loopback address, silently restoring the
 * pooling. `198.18.0.0/15` is RFC 2544 benchmark space: public, and none of the
 * ranges Echo skips.
 *
 * The third octet identifies the file and the fourth the test within it, so a
 * refusal in a log names its origin — `198.18.16.7` is the seventh scenario of
 * the guest file.
 *
 * ADDING A SPEC FILE? Give it its own third octet below.
 *
 * `rate-limit.spec.ts` is deliberately ABSENT. It drives its own API instance on
 * its own port with its own tiny limits, so its isolation is by process, not by
 * identity — and two of its scenarios rotate this very header as their subject.
 * ───────────────────────────────────────────────────────────────────────────────
 */
export const CLIENT_SUBNETS = {
  "admin-console": 11,
  "cache-refresh": 12,
  "dead-ends": 13,
  "event-social": 14,
  "free-registration": 15,
  "guest-purchase": 16,
  "hydration": 17,
  "shell-correspondence": 18,
  "staff-rbac": 19,
  "tenant-pos": 20,
  "booth-awards": 21,
  "event-admin": 22,
  "gate-keeper": 23,
  "operator-scan": 24,
  "booth-management": 25,
  "user-management": 26,
  "point-settings": 27,
  profile: 28,
  "event-fees": 29,
  "admin-event": 30,
  "attendance-overview": 31,
  "visitor-leaderboard": 32,
  "story-mission": 33,
  "staff-session-refresh": 34,
  "super-admin-leaderboard": 35,
  "object-store-privacy": 36,
} as const;

/** Scenarios issued so far per file, so each gets its own fourth octet. */
const issued = new Map<string, number>();

/**
 * The next client address for a spec file, as a header block.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * FOR A CONTEXT THE TEST LAUNCHES ITSELF, which `clientIdentity` cannot reach.
 *
 * `clientIdentity` is a FIXTURE: it sets `extraHTTPHeaders` on the context
 * Playwright builds for the scenario. A scenario that calls `chromium.launch()`
 * and `browser.newContext()` itself — the fake-camera browsers the scan specs
 * need — gets none of that, so it presented the runner's own address. That
 * address is loopback, which the API's extractor walks past as a proxy hop, so
 * EVERY such context pooled into one allowance.
 *
 * The staff-login limit and the account lockout are still on, on the rig. Five
 * scenarios across two spec files sign in through those pooled contexts, and in
 * a FULL run — never in isolation — that is enough to start refusing.
 *
 * It shares the same counter as the fixture, so a launched context and a
 * fixture context in the same file never collide on a fourth octet.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function clientAddressHeaders(
  spec: keyof typeof CLIENT_SUBNETS,
): Record<string, string> {
  const n = (issued.get(spec) ?? 0) + 1;
  issued.set(spec, n);
  return {
    "X-Forwarded-For": `198.18.${CLIENT_SUBNETS[spec]}.${(n % 254) + 1}`,
  };
}

/**
 * The option block a spec file declares at its top, so every scenario in it
 * carries an identity of its own:
 *
 *   test.use(clientIdentity("hydration"));
 */
export function clientIdentity(spec: keyof typeof CLIENT_SUBNETS): {
  extraHTTPHeaders: TestFixture<Record<string, string>, PlaywrightFixtures>;
} {
  return {
    // The empty destructuring pattern is REQUIRED and cannot be a named
    // parameter: Playwright parses this function's source to work out which
    // fixtures it depends on, and refuses anything else with "First argument
    // must use the object destructuring pattern".
    // eslint-disable-next-line no-empty-pattern
    extraHTTPHeaders: async ({}, use) => {
      // Wraps at 254 rather than overflowing the octet. A file with more than
      // 254 scenarios would begin reusing addresses from the start of its own
      // range, which is still far better than one address for the whole file.
      const n = (issued.get(spec) ?? 0) + 1;
      issued.set(spec, n);
      await use({
        "X-Forwarded-For": `198.18.${CLIENT_SUBNETS[spec]}.${(n % 254) + 1}`,
      });
    },
  };
}

/**
 * Says which stack this run is about to exercise (FR-038g-ii).
 *
 * Printed rather than left implicit because the hazard of a second frontend
 * mode is not that it exists, but that a green report from the fast one is
 * mistaken for the gate. A report that does not say what produced it is the
 * green-because-nobody-looked failure with an extra step.
 */
export function describeRun(): string {
  const stack = config.devServer
    ? "frontend: next dev (ITERATION AID — not the acceptance gate)"
    : `frontend: production build in ${config.distDir}`;
  return [
    stack,
    `cache: ${config.cacheEnabled ? "on" : "OFF"}`,
    // Both, separately: a run where the rig throttles but the main API does not
    // is the ordinary one, and a banner that collapsed the two would describe
    // neither.
    `throttle rig: ${config.rateLimitEnabled ? "on" : "OFF"}`,
    `main api throttling: ${
      config.mainRateLimitEnabled && config.rateLimitEnabled
        ? "on (shipped thresholds)"
        : "OFF"
    }`,
    // Which of spec 030's two modes this run proves: sessions that slide as
    // they are used, or sessions that do not. The off run verifies SC-002, and
    // a report that did not say which mode produced it would describe neither.
    `session refresh: ${config.staffRefreshEnabled ? "on" : "OFF"}`,
  ].join(" | ");
}

/**
 * Refuses to run against anything that looks like a real database.
 *
 * The suite TRUNCATEs every table on every run. That is the right behaviour for
 * a disposable local stack and a catastrophe anywhere else, so the guard is a
 * hard failure rather than a warning — a UAT suite that can be pointed at
 * production by a stray environment variable is a liability, not a test.
 */
export function assertDisposableDatabase(url: string): void {
  const host = new URL(url.replace(/^postgres(ql)?:/, "http:")).hostname;
  const local = ["localhost", "127.0.0.1", "::1", "postgres", "db", "host.docker.internal"];

  if (!local.includes(host)) {
    throw new Error(
      `Refusing to run: E2E_DATABASE_URL points at "${host}", which is not a local host.\n` +
        `This suite TRUNCATEs every table. Point it at a disposable database.`,
    );
  }
  if (/prod|production|live/i.test(url)) {
    throw new Error(
      `Refusing to run: E2E_DATABASE_URL looks production-shaped (${url.replace(/:[^:@]*@/, ":***@")}).`,
    );
  }
}
