import { GlobalRegistrator } from "@happy-dom/global-registrator";

/**
 * The unit tier's preload (frontend-architecture-refactor FR-063, research R34).
 *
 * This replaced the previous runner's setup file, which is now deleted.
 *
 * The STRUCTURE is unchanged from the file it replaced, because the structure
 * was already right: install `window`/`document`/`localStorage` first, and load
 * React and the testing library only afterwards — both capture globals at module
 * load, so a static import at the top of this file would bind them to a DOM that
 * does not exist yet. Bun's own Testing Library guide prescribes the same shape
 * for the same reason.
 */
/**
 * The timezone is PINNED, and this is stricter than the runner it replaces.
 *
 * `bun test` resolves to **UTC** where the previous runner inherited the
 * machine's zone. That difference is not cosmetic: `toDateTimeLocal` formats in
 * local time, so `2026-09-02T02:00:00Z` renders as `09:00` at UTC+7 and `02:00`
 * at UTC, and a test asserting the former simply failed.
 *
 * Inheriting the machine's zone — what happened before — is the worse of the two
 * behaviours: it made those assertions pass here and fail for any contributor in
 * another zone, without anyone noticing which zone they depended on. Pinning
 * makes the suite say what it assumes. Asia/Jakarta is the product's market and
 * the zone the existing expectations were written against.
 *
 * Must be set before the first `Date` or `Intl` use; this file runs first.
 */
process.env.TZ = "Asia/Jakarta";

if (typeof globalThis.document === "undefined") {
  GlobalRegistrator.register({ url: "http://localhost:3000" });
}

const { cleanup } = await import("@testing-library/react");
const matchers = await import("@testing-library/jest-dom/matchers");
const { afterEach, beforeEach, expect, mock, setDefaultTimeout } =
  await import("bun:test");
const { restoreAll } = await import("@/lib/test/globals");

// The previous runner had a dedicated jest-dom entry point that registered these
// by side effect. There is no equivalent for this one, so they are extended
// explicitly.
expect.extend(matchers as never);

/*
  THREE TIMES BUN'S 5000ms DEFAULT, BECAUSE THE DEFAULT IS A MACHINE-LOAD
  THRESHOLD HERE RATHER THAN A CORRECTNESS ONE (measured 2026-09-04).

  The interaction tests that drive a dialog or a popover — `AdjustDialog`,
  `IconPicker`, `TransactionForm`, `AwardPanel` — finish in 200-500ms on an idle
  machine. Under CPU contention they take 8-20s and time out, and WHICH of them
  fails moves between runs, because `--parallel` puts 175 files on 12 cores and
  the outcome is a race between the test finishing and the clock. A suite whose
  failures relocate run to run is reporting the machine, not the code, and a
  pre-commit hook that refuses a commit because a chat client is busy is not
  reporting a defect either.

  A timed-out test is also worse than a slow one: it is aborted mid-interaction,
  and the next test in the same file has been observed asserting against a value
  only the aborted test could have produced — so one starved test reports as two
  failures, the second with a wrong-value message pointing nowhere near the
  cause.

  THIS BELONGS HERE AND NOT IN `bunfig.toml`. `[test].timeout` there is not a
  key Bun reads: it is accepted without complaint and silently ignored, and the
  only sign is that timeouts keep reporting `5000ms`. `setDefaultTimeout` is the
  documented API and it must run before the first test, which is what the
  preload is.

  What this buys, stated honestly: it widens the margin, it does not remove the
  dependency on load. 15s covers the 8-20s measured against a concurrent
  production build. It does NOT save the suite under sustained oversubscription.
  It is a ceiling, not a removal — a genuinely hung test still fails, just later.
  A test needing this much time on an IDLE machine is a defect in the test, and
  this is not the place to absorb it.
*/
setDefaultTimeout(15_000);

beforeEach(() => {
  // Every test starts from a known API base URL and an empty token store, so no
  // test can leak an authenticated session into the next one.
  //
  // One address, and only the server-side one (frontend-architecture-refactor FR-001, T081). The
  // published variable is gone: nothing the browser can reach knows where the
  // API lives, so there is no second value for a test to set.
  process.env.API_BASE_URL = "http://api.test/api/v1";
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  // Restores what `spyOn` replaced.
  mock.restore();
  // And what `stubGlobal`/`stubEnv` replaced. This runner has no
  // `unstubAllGlobals`, so the helper keeps the ledger and this undoes it once
  // for every test — no test has to remember (FR-064).
  restoreAll();
});
