import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import baseline from "./untested-baseline.json";

/**
 * The two exemption lists must not drift apart.
 *
 * `untested-baseline.json` says what needs no unit test; `vitest.config.ts`'s
 * `test.coverage.exclude` says what coverage does not measure. FR-057 and
 * FR-058 intend them to be one list, and the config's own comment claims they
 * are: "two copies of one list is two lists that drift".
 *
 * They had ALREADY drifted when this test was written, which is the whole
 * argument for it. The claim lived in a comment, and a comment cannot fail.
 */

const coverageIgnorePatterns = (() => {
  const config = fs.readFileSync(
    path.join(import.meta.dirname, "..", "vitest.config.ts"),
    "utf8",
  );
  const coverageSection = config.indexOf("coverage: {");
  const start = config.indexOf("exclude: [", coverageSection);
  const block = config.slice(start, config.indexOf("\n      ],", start));
  return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
})();

const lintPatterns = baseline.patterns.map((p) => p.pattern);

/**
 * Bun's `*.config.*` and the lint rule's globstar-prefixed equivalent mean the
 * same thing in their own dialects: Bun matches a leading bare star at any
 * depth, this rule's matcher does not. Compared on the normalised form, so a
 * dialect difference is not read as a drift.
 */
const normalise = (glob: string) => glob.replace(/^\*\*\//, "");

/**
 * Exemptions the LINT rule has and coverage does not, each with the reason it
 * is safe. A ratchet: anything not named here fails.
 */
const LINT_ONLY: Record<string, string> = {
  "public/**":
    "Static assets. Never .ts/.tsx, so coverage would never see them anyway.",
  "**/template.tsx":
    "A Next.js shell like the others; coverage's list predates it, and no such file exists in this tree yet.",
  "**/default.tsx":
    "A Next.js shell like the others; coverage's list predates it, and no such file exists in this tree yet.",
  "**/*-data.ts":
    "A static data table has no behaviour. Coverage WOULD count one if a test loaded it, which is a real if small difference — recorded rather than hidden.",
};

describe("the exemption lists", () => {
  it("gives every pattern a reason", () => {
    // The rule refuses to load without one; this states it as a contract rather
    // than leaving it to be discovered by a crash.
    for (const entry of baseline.patterns) {
      expect(entry.reason).toBeTruthy();
    }
  });

  it("exempts everything coverage already ignores", () => {
    // The direction that matters. A path coverage does not measure, but which
    // the lint rule still demands a test for, produces a test written only to
    // satisfy a rule — and never counted.
    const exempt = new Set(lintPatterns.map(normalise));
    const missing = coverageIgnorePatterns
      .map(normalise)
      .filter((p) => !exempt.has(p));

    expect(missing).toEqual([]);
  });

  it("records every lint-only exemption with a reason", () => {
    const ignored = new Set(coverageIgnorePatterns.map(normalise));
    const undocumented = lintPatterns
      .filter((p) => !ignored.has(normalise(p)))
      .filter((p) => !LINT_ONLY[p]);

    expect(undocumented).toEqual([]);
  });

  it("keeps LINT_ONLY from going stale", () => {
    // An entry that is no longer lint-only must leave the list, or the
    // allowance quietly becomes permanent.
    const ignored = new Set(coverageIgnorePatterns.map(normalise));
    const stale = Object.keys(LINT_ONLY).filter(
      (p) => !lintPatterns.includes(p) || ignored.has(normalise(p)),
    );

    expect(stale).toEqual([]);
  });

  it("keeps the exact module list free of anything a pattern already covers", () => {
    // A module listed as debt AND matched by a category exemption is a debt
    // nobody can pay off: removing its entry would change nothing, so the list
    // would stop being an honest count of what is owed.
    const regexps = lintPatterns.map(
      (glob) =>
        new RegExp(
          `^${glob
            .split("**/")
            .map((part) =>
              part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"),
            )
            .join("(?:.*/)?")}$`,
        ),
    );
    const covered = baseline.modules.filter((m) =>
      regexps.some((r) => r.test(m)),
    );

    expect(covered).toEqual([]);
  });
});
