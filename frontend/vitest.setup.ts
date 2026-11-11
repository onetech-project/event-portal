import { cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, expect, vi } from "vitest";

import { restoreAll } from "@/lib/test/globals";

// The runner this replaced (`bun test`) shipped `toStartWith`/`toEndWith` as
// built-ins; Vitest does not, so they are added back rather than rewriting
// every call site.
expect.extend({
  toStartWith(received: unknown, expected: string) {
    const pass = typeof received === "string" && received.startsWith(expected);
    return {
      pass,
      message: () =>
        `expected ${JSON.stringify(received)} ${pass ? "not " : ""}to start with ${JSON.stringify(expected)}`,
    };
  },
  toEndWith(received: unknown, expected: string) {
    const pass = typeof received === "string" && received.endsWith(expected);
    return {
      pass,
      message: () =>
        `expected ${JSON.stringify(received)} ${pass ? "not " : ""}to end with ${JSON.stringify(expected)}`,
    };
  },
});

/**
 * The unit tier's setup file (frontend-architecture-refactor FR-063, research R34).
 *
 * The timezone is PINNED, matching the runner it replaced (`bun test`
 * resolved to UTC; `toDateTimeLocal` formats in local time, so pinning is
 * what makes the suite say what it assumes rather than depend on whichever
 * zone happens to run it). Asia/Jakarta is the product's market and the zone
 * the existing expectations were written against.
 *
 * Must be set before the first `Date` or `Intl` use; this file runs first.
 */
process.env.TZ = "Asia/Jakarta";

/*
  A GUARD, NOT A POLYFILL — and it names the one thing that can cause this.

  `window.localStorage` is missing only when the suite is executing under
  NODE rather than Bun. Node 22+ defines a global `localStorage` of its own
  (the "--localstorage-file was not provided" ExperimentalWarning is it), and
  Vitest's `populateGlobal` SKIPS any key already present on `globalThis` —
  so happy-dom's Storage is never installed, and every test then dies in the
  `beforeEach` below with "Cannot read properties of undefined".

  That happened for real, on 2026-09-21, and only inside `git commit`: husky
  sources `~/.config/husky/init.sh`, whose stated job is to put nvm's node on
  PATH for hooks. Bun then honours the `#!/usr/bin/env node` shebang on
  `node_modules/.bin/vitest` and hands the run to Node — inside hooks and
  nowhere else. 2788 passing tests became 2788 identical type errors, with
  nothing in the message naming a runtime. It is the same trap AGENTS.md
  records for Playwright and `__dirname`, wearing a different costume.

  The `test:unit*` scripts pin the runtime with `bun --bun`. This says so when
  something unpins it, rather than letting the suite fail 2788 times over.
  It is deliberately NOT a fallback: localStorage is not the only thing that
  differs between the two runtimes (zod's resolution and the coverage provider
  both do too), so a suite that quietly repaired this one would be claiming a
  green run it has not earned.

  IT TESTS FOR THE METHOD, NOT FOR THE OBJECT, and that is not defensive
  noise — the two installed Node versions disagree about which it is. On
  v26.5.1 `globalThis.localStorage` is `undefined`, so a truthiness check
  catches it; on v25.8.1 it is a TRUTHY null-prototype object carrying no
  `clear`, so a truthiness check sails past and the suite dies in the
  `beforeEach` below with `clear is not a function` — the exact cryptic
  failure this guard exists to replace. `?.clear` is what covers both.
*/
if (typeof window.localStorage?.clear !== "function") {
  throw new Error(
    "The unit tier is running under Node, not Bun — happy-dom's localStorage " +
      "was not installed because Node already defines a global one. Run it " +
      "through the package scripts, which pin the runtime with `bun --bun`. " +
      "(A git hook putting node on PATH is the usual cause.)",
  );
}

vi.setConfig({ testTimeout: 15_000 });

/*
  AN <img> IS STILL LOADING, NOT ALREADY BROKEN (spec 033 research R4).

  happy-dom never fetches an image, and it reports every one as
  `complete === true` with `naturalWidth === 0` — measured 2026-11-11. In a
  browser that pair is the signature of an image that FAILED; a freshly attached
  image that is still on its way reports `complete === false`.

  `EventMark` reads exactly that signature to catch a logo that failed before
  hydration (React attaches the `error` listener at hydration and never replays
  an earlier one). Under happy-dom's default every brand mark in every test would
  therefore look broken and fall down the ladder to the word "Manjo".

  So the default here is the browser's for an image in flight: not complete. A
  test that wants a failed image says so explicitly — `event-mark.test.tsx`'s
  `brokenImagesExcept` overrides this getter and restores it. Nothing else in the
  application reads `complete` (checked when this was added).
*/
Object.defineProperty(HTMLImageElement.prototype, "complete", {
  configurable: true,
  get() {
    return false;
  },
});

beforeEach(() => {
  // Every test starts from a known API base URL and an empty token store, so
  // no test can leak an authenticated session into the next one.
  process.env.API_BASE_URL = "http://api.test/api/v1";
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // And what `stubGlobal`/`stubEnv` replaced. This helper keeps its own
  // ledger and this undoes it once for every test — no test has to remember
  // (FR-064).
  restoreAll();
});
