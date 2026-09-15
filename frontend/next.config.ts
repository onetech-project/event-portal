import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /**
   * The React Compiler, stable in this major (frontend-architecture-refactor FR-067).
   *
   * It memoizes components automatically, so the browser re-renders less without
   * anyone hand-placing `useMemo`. Enabled deliberately and ALONE — this is the
   * only change in its landing, because it is also the only one in this phase
   * that alters what actually executes in the browser (Principle X), and a red
   * acceptance run needs exactly one suspect.
   *
   * It costs build time: the stable option runs through Babel, and this
   * framework's own documentation says so. Measured on this project, clean
   * builds: 28s before, and see the landing record for after.
   *
   * There is a Babel-free Rust port behind `experimental.turbopackRustReactCompiler`
   * and it is REJECTED, not overlooked. This specification argued both of the
   * config's previous `experimental` blocks out — FR-006f and FR-024g — and
   * re-adding one to save build time, on a self-hosted deployment with no
   * content-delivery layer in front of it, would reverse that reasoning for a
   * smaller prize than the one it was applied to.
   */
  reactCompiler: true,

  allowedDevOrigins: ["544f-110-239-80-254.ngrok-free.app"],

  /**
   * Where the build output goes (frontend-architecture-refactor FR-038g-iii).
   *
   * `.next` for the application, always. The acceptance suite sets
   * `E2E_DIST_DIR` so its own production build — which it now makes on every
   * run (FR-038g) — lands inside `__test__/` instead of overwriting the
   * directory `next dev` and `npm run build:check` share. Running a production
   * build over a dev server's `.next` makes the frontend answer 404 for routes
   * that exist, which reads as a routing regression and is not one.
   *
   * `distDir` has no command-line flag, so the environment is the only way to
   * vary it, and BOTH halves of the suite's server — `next build` and
   * `next start` — must be given the same value.
   *
   * It must stay inside `__test__/`. Building to a custom directory makes the
   * framework append that directory's generated types to THIS package's
   * `tsconfig.json`; under `__test__/` the existing `"exclude"` entry
   * neutralises them, at the frontend root they would enter the program
   * `next build` type-checks (FR-038b-iii, research R28/R29).
   */
  distDir: process.env.E2E_DIST_DIR ?? ".next",

  // Emits .next/standalone with a minimal server.js and only the node_modules
  // actually reached, so the runtime image needs no npm install.
  output: "standalone",

  /**
   * `/` forwards to the event listing (frontend-architecture-refactor FR-026b).
   *
   * ───────────────────────────────────────────────────────────────────────────
   * Declared here rather than as a `redirect()` in a page, and the reason is the
   * status code.
   *
   * A server component's `redirect()` answers **200** carrying a redirect
   * instruction, not a 3xx — the same framework behaviour frontend-architecture-refactor SC-039 had to
   * be reworded around. That is fine when the point is where the visitor ends
   * up, but FR-026b's decision was specifically about **permanence**: temporary
   * so `/` stays reclaimable, because a permanent redirect is cached by browsers
   * and crawlers for effectively ever. A 200 cannot express either, so the
   * decision would have been unobservable and untestable.
   *
   * Declared here it is a real 307, decided before any page is rendered.
   *
   * `permanent: false` is the whole point. Do not "tidy" it to true without
   * re-opening FR-026b: a crawler that caches a 308 will not come back to ask.
   * ───────────────────────────────────────────────────────────────────────────
   */
  async redirects() {
    return [{ source: "/", destination: "/events", permanent: false }];
  },
};

export default nextConfig;
