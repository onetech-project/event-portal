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
const { afterEach, beforeEach, expect, mock } = await import("bun:test");
const { restoreAll } = await import("@/lib/test/globals");

// The previous runner had a dedicated jest-dom entry point that registered these
// by side effect. There is no equivalent for this one, so they are extended
// explicitly.
expect.extend(matchers as never);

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
