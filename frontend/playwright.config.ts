import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { config as env, describeRun } from "./__test__/support/env";

// Anchored to this config file rather than the working directory. Playwright
// resolves the html reporter's outputFolder against the CWD, and the suite is
// launched from the frontend root — which is now also where this file sits, so
// a bare relative path would drop the report beside the application's source
// instead of into the suite's directory (frontend-architecture-refactor T201).
const reportDir = path.join(__dirname, "__test__", "playwright-report");

/**
 * The suite brings up the whole stack itself: a Manjo stub, the Go API, and
 * the Next.js dev server, all on ports offset from the normal dev ones so a run
 * never collides with a stack you already have open.
 *
 * PostgreSQL and Redis are NOT started here — they are containers, and owning
 * their lifecycle from a test runner makes failures much harder to read. Bring
 * them up first:
 *
 *   docker compose up -d postgres redis && docker compose run --rm migrate up
 */

// Resolved by Playwright against this config file's directory, which is
// frontend/ — this file moved up out of __test__/ in frontend-architecture-refactor (FR-038f), and
// every config-relative path in it lost a level at the same time. Nothing here
// resolves against the working directory, deliberately: a wrong path in this
// file does not fail a run, it silently writes the suite's output into the
// application's tree (FR-038c-iv).
const backendDir = "../backend";
const frontendDir = ".";

/** The port the suite's frontend answers on, offset from the normal dev one. */
const frontendPort = 3100;

/**
 * E2E_SLOW_MO pauses before every browser operation so a headed run can be
 * watched. Each pause is spent inside the test, so the timeouts have to grow
 * with it — at the 500ms default of `npm run test:slow` a spec does a few
 * hundred operations, which is minutes, not seconds.
 */
// Stated at start-up, so a report can never be mistaken for one produced by a
// different stack (FR-038g-ii).
if (env.manageServers) console.log(`\n  e2e → ${describeRun()}\n`);

const slowMo = env.slowMo;
const slowFactor = slowMo > 0 ? 1 + slowMo / 125 : 1;
const scaled = (ms: number) => Math.round(ms * slowFactor);

export default defineConfig({
  testDir: "./__test__/specs",
  // Stated rather than inherited (frontend-architecture-refactor T018), and load-bearing now that this
  // config sits at the frontend root. Playwright's default matches `*.spec.*`
  // AND `*.test.*`, and the application's unit tests are colocated beside their
  // subjects throughout frontend/ — so with `testDir` one level up, this pattern
  // is what stands between this runner and every unit-test file in the project.
  testMatch: /.*\.spec\.ts$/,
  outputDir: "./__test__/test-results",

  // Every spec truncates and re-seeds the database, so they cannot share one.
  // Serial execution is the honest choice here rather than a performance bug.
  fullyParallel: false,
  workers: 1,

  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,

  // Generous: a cold `next dev` compiles routes on first visit, and the
  // post-payment chain (tickets, PDF, SMTP) is asynchronous by design.
  timeout: scaled(90_000),
  expect: { timeout: scaled(15_000) },

  // `outputFolder` is stated explicitly and resolved against this config file
  // (frontend-architecture-refactor T010). The default is relative to the working directory, and since
  // the suite is now launched from the frontend root rather than from here, the
  // default scattered `playwright-report/` into frontend/ — outside this
  // directory's .gitignore, and therefore committable.
  reporter: process.env.CI
    ? [
        ["github"],
        ["html", { open: "never", outputFolder: reportDir }],
        ["list"],
      ]
    : [["html", { open: "never", outputFolder: reportDir }], ["list"]],

  use: {
    baseURL: env.frontendURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    actionTimeout: scaled(15_000),
    navigationTimeout: scaled(30_000),
    launchOptions: { slowMo },
  },

  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  webServer: env.manageServers
    ? [
        {
          name: "gateway-stub",
          // No `cwd`, so this resolves against the config file's directory —
          // which is frontend/ now, not __test__/ (frontend-architecture-refactor FR-038c-iv).
          command:
            "node --experimental-strip-types __test__/support/gateway-stub.ts",
          url: `${env.gatewayStubURL}/__stub/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 30_000,
          env: { E2E_GATEWAY_PORT: "8101" },
          stdout: "pipe",
          stderr: "pipe",
        },
        {
          name: "api",
          // `go run` rebuilds on every start, which keeps the suite honest about
          // testing the working tree rather than a stale binary.
          command: "go run ./cmd/api",
          cwd: backendDir,
          url: `${env.apiRootURL}/healthz`,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          stdout: "pipe",
          stderr: "pipe",
          env: {
            APP_PORT: "8100",
            // The two halves of the address rule, and they only work as a pair
            // (Constitution Principle X; spec 018 Principle IX).
            //
            // The frontend forwards each visitor's address (TRUST_PROXY_HEADERS
            // below), and this names who may assert one. Main's default is to
            // ignore X-Forwarded-For entirely — correct, because a throttle
            // keyed on a header any caller can set is not a throttle — so
            // without this line every guest arrives as the application server
            // and the eleven-networks scenario sees six of eleven refused.
            //
            // Loopback only: the frontend under test is a host process.
            TRUSTED_PROXY_CIDRS: "127.0.0.1/32,::1/128",
            APP_BASE_URL: env.apiRootURL,
            FRONTEND_URL: env.frontendURL,
            DATABASE_URL: env.databaseURL,
            JWT_SECRET: env.jwtSecret,
            LOG_LEVEL: "warn",

            // Payment goes through the stub, never a real gateway.
            PG_BASE_URL: env.gatewayStubURL,
            PG_SERVER_KEY: env.pgServerKey,
            PG_CLIENT_KEY: env.pgClientKey,
            // The whole of the callback's authentication: Manjo notifications
            // carry no signature, so the suite impersonates the gateway by
            // presenting this as a bearer token.
            PG_CALLBACK_TOKEN: env.pgCallbackToken,

            // Short windows so hold-expiry scenarios do not take an hour, but
            // still above PAYMENT_EXPIRY's documented 15-minute floor.
            PAYMENT_EXPIRY: "15m",
            PAYMENT_WINDOW: "14m",
            // Grows with E2E_SLOW_MO: a watched checkout takes far longer than
            // 30s to click through, and an expired hold would fail the run for
            // a reason that has nothing to do with the code under test.
            BOOKING_HOLD: `${Math.round(scaled(30_000) / 1000)}s`,
            PAYMENT_SWEEP_INTERVAL: "3s",

            // Pinned, and load-bearing (spec 016 T067). The API otherwise
            // inherits the developer's zone. Every displayed time is rendered in
            // Asia/Jakarta by explicit conversion, so a suite running on a
            // Jakarta machine would pass whether or not that conversion exists —
            // which is exactly the bug this pin exists to keep visible. UTC also
            // matches the deployed container, where time.Local is UTC.
            TZ: "UTC",

            REDIS_URL: env.cacheEnabled ? env.redisURL : "",
            CACHE_ENABLED: String(env.cacheEnabled),

            // Principle IX. The main API keeps the shipped thresholds so the
            // guest journey is exercised against what actually ships; only the
            // master switch follows the run's mode.
            RATE_LIMIT_ENABLED: String(env.rateLimitEnabled),
            CACHE_TTL: "10m",
            METRICS_ENABLED: "true",

            // Mailpit, and it is REQUIRED — not merely tolerated as it was
            // while nothing inspected the message. The delivery specs read the
            // real MIME back off it (spec 016), so a refused connection is a
            // failure, not a shrug. Bring it up with the rest:
            //   docker compose up -d postgres redis mailpit
            SMTP_HOST: process.env.E2E_SMTP_HOST ?? "localhost",
            SMTP_PORT: process.env.E2E_SMTP_PORT ?? "1025",
            SMTP_FROM: "uat@example.com",
          },
        },
        {
          // The throttle rig: a second API on its own port, with thresholds
          // small enough that a scenario can trip a limit in a second or two.
          //
          // It is a separate PROCESS on purpose. Throttle state is keyed per
          // client and lives in one process's memory, and every request in a
          // local run arrives from the same address — so draining a bucket on
          // the main API would refuse an unrelated scenario until it refilled.
          // Isolating it here is what Principle VIII's "Both throttling modes"
          // bullet asks for.
          name: "api-throttle",
          command: "go run ./cmd/api",
          cwd: backendDir,
          url: `${env.throttleApiURL}/healthz`,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          stdout: "pipe",
          stderr: "pipe",
          env: {
            APP_PORT: "8102",
            APP_BASE_URL: env.throttleApiURL,
            FRONTEND_URL: env.frontendURL,
            DATABASE_URL: env.databaseURL,
            JWT_SECRET: env.jwtSecret,
            LOG_LEVEL: "warn",
            PG_BASE_URL: env.gatewayStubURL,
            PG_SERVER_KEY: env.pgServerKey,
            PG_CLIENT_KEY: env.pgClientKey,
            PG_CALLBACK_TOKEN: env.pgCallbackToken,
            PAYMENT_EXPIRY: "15m",
            PAYMENT_WINDOW: "14m",
            BOOKING_HOLD: `${Math.round(scaled(30_000) / 1000)}s`,
            PAYMENT_SWEEP_INTERVAL: "3s",
            TZ: "UTC",
            REDIS_URL: "",
            CACHE_ENABLED: "false",
            METRICS_ENABLED: "false",
            SMTP_HOST: process.env.E2E_SMTP_HOST ?? "localhost",
            SMTP_PORT: process.env.E2E_SMTP_PORT ?? "1025",
            SMTP_FROM: "uat@example.com",

            // The whole point of this instance. Follows the run's mode so the
            // throttling-off run exercises the disabled path on the same rig.
            RATE_LIMIT_ENABLED: String(env.rateLimitEnabled),
            // Two lookups then refuse: small enough to trip quickly, and a
            // retention comfortably above the 2/1 = 2s refill window.
            RATE_LIMIT_TICKET_LOOKUP_RATE: "1",
            RATE_LIMIT_TICKET_LOOKUP_BURST: "2",
            RATE_LIMIT_IDLE_TTL: "30s",
            // The retention above must clear the LONGEST window it retains, and
            // the resend's default 60s would exceed it — startup refuses, which
            // is how this rig first proved the rule works. Shortened here rather
            // than raising retention, so the rig stays quick.
            RATE_LIMIT_RESEND_WINDOW: "5s",
            // Same reason, second occurrence (spec 022). Free registration ships
            // with burst 10 at 0.2/s — a 50s refill, deliberately large so a
            // guest registering a group of ten from one device is not refused
            // partway. That exceeds this rig's 30s retention and startup refuses,
            // which is the rule working twice.
            //
            // Shortened here, not raised there: this instance exists to trip
            // limits quickly, and 3/0.2 is a 15s refill that fits. The shipped
            // default is asserted in the Go tier
            // (TestRegistrationBurstAdmitsAWholeGroup), so lowering it for the rig
            // cannot quietly become lowering it for production.
            RATE_LIMIT_REGISTER_BURST: "3",
            // Left ON at shipped values so the per-surface switch has something
            // to contrast against (FR-022).
            RATE_LIMIT_AVAILABILITY_ENABLED: "true",
            // Switched OFF individually, to prove one surface can be relieved
            // while another stays in force.
            RATE_LIMIT_BOOK_ENABLED: "false",
          },
        },
        {
          name: "frontend",
          // A PRODUCTION BUILD, built by this run (frontend-architecture-refactor FR-005k, FR-038g).
          //
          // The suite used to start `next dev`, because the API address was
          // compiled into the bundle and could not be pointed at the suite's
          // own API port. FR-005j-i moved that address to start-up, so the
          // constraint is gone and the gate can test the artifact that ships
          // instead of one that never leaves a developer's machine.
          //
          // Rebuilt EVERY run, deliberately, for the same reason `go run
          // ./cmd/api` above rebuilds the API: a reused build lets the gate
          // pass against source the developer has since edited.
          //
          // Skipping the build is still possible and still deliberate —
          // `reuseExistingServer` is true outside CI and Playwright probes the
          // URL before running this command at all, so a server already
          // listening on the port is adopted and none of this executes.
          //
          // E2E_DIST_DIR keeps the output inside __test__/ rather than over the
          // application's .next (FR-038g-iii); both halves below need it.
          command: env.devServer
            ? `npm run dev -- --port ${frontendPort}`
            : `npm run build && npm run start -- --port ${frontendPort}`,
          cwd: frontendDir,
          url: env.frontendURL,
          reuseExistingServer: !process.env.CI,
          // Covers a production BUILD as well as a boot (FR-038g).
          timeout: env.devServer ? 180_000 : 420_000,
          stdout: "pipe",
          stderr: "pipe",
          env: {
            API_BASE_URL: env.apiURL,
            // Read by next.config.ts for BOTH the build and the start above.
            E2E_DIST_DIR: env.distDir,

            // Five values the payment frame USED to print, supplied here on
            // purpose. Do not delete them as dead configuration — they are what
            // makes the "the card shows none of this" assertion mean something
            // (spec 020 research D-3).
            //
            // `frontend/.env` is gitignored, so a developer's machine sets these
            // via NEXT_PUBLIC_* and CI sets nothing at all. Without this block
            // the assertion is red locally and GREEN IN CI before the change —
            // a regression pin that pins nothing, which is exactly the
            // "green because the suite never looked" failure Principle VIII
            // names. Supplying them here makes the check red-then-green in both
            // places.
            //
            // The bare names are deliberate: runtimeConfigFromEnv() reads the
            // bare name before the NEXT_PUBLIC_ one, so these win over whatever
            // .env a developer happens to have. Sentinel values rather than
            // plausible ones, so a failure reads as a diagnosis.
            //
            // After spec 020 nothing reads them, which makes this block the
            // FR-013 scenario too: a deployment still exporting the retired
            // names starts normally and ignores them.
            QRIS_MERCHANT_NAME: "E2E-MERCHANT-MUST-NOT-RENDER",
            QRIS_MERCHANT_ID: "E2E-NMID-MUST-NOT-RENDER",
            QRIS_TERMINAL_LABEL: "E2E-TERMINAL-MUST-NOT-RENDER",
            QRIS_ACQUIRER_CODE: "E2E-ACQUIRER-MUST-NOT-RENDER",
            QRIS_PRINT_VERSION: "E2E-VERSION-MUST-NOT-RENDER",

            // Stated rather than left to the default, because a spec that gives
            // guests distinct addresses does it by setting the proxy headers a
            // browser would never send (SC-021). Without this the server is
            // entitled to ignore them and the scenario would pass by accident.
            TRUST_PROXY_HEADERS: "true",
          },
        },
      ]
    : undefined,
});
