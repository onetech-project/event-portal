/**
 * The coverage floor, enforced globally (frontend-architecture-refactor FR-055, FR-059).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why this script exists rather than the runner's own `coverageThreshold`.
 *
 * That option is applied PER FILE, and it says so nowhere. Measured: `services/`
 * aggregates 78.14% of lines and still fails a 0.50 threshold, because one file
 * in it sits at 16.67%. It also reports NOTHING when it fails — the run simply
 * exits 1 with a green-looking test summary above it, which is the worst shape a
 * gate failure can take.
 *
 * FR-059 pins a GLOBAL baseline, deliberately: a per-file floor set low enough
 * for the least-covered file is not a floor at all, and set high enough to mean
 * something it refuses every commit. So the aggregate is computed here, from the
 * lcov artifact the run already writes (FR-060), and the failure names the
 * numbers.
 * ─────────────────────────────────────────────────────────────────────────────
 */
import { readFileSync } from "node:fs";

const baseline = JSON.parse(
  readFileSync(new URL("./coverage-baseline.json", import.meta.url), "utf8"),
);
const lcov = readFileSync("coverage/lcov.info", "utf8");

const sum = (key) =>
  lcov
    .split("\n")
    .filter((l) => l.startsWith(`${key}:`))
    .reduce((total, l) => total + Number(l.slice(key.length + 1)), 0);

const found = { lines: sum("LF"), functions: sum("FNF") };
const hit = { lines: sum("LH"), functions: sum("FNH") };

let failed = false;
for (const metric of ["lines", "functions"]) {
  // A denominator of zero means the artifact is not what we think it is.
  if (found[metric] === 0) {
    console.error(
      `coverage: no ${metric} recorded — is coverage/lcov.info stale?`,
    );
    failed = true;
    continue;
  }
  const actual = hit[metric] / found[metric];
  const floor = baseline[metric];
  const pct = (n) => `${(n * 100).toFixed(2)}%`;
  if (actual < floor) {
    console.error(
      `coverage: ${metric} ${pct(actual)} is below the floor ${pct(floor)} ` +
        `(${hit[metric]}/${found[metric]}). Add tests, or raise the floor ` +
        `deliberately in scripts/coverage-baseline.json and say why.`,
    );
    failed = true;
  } else {
    console.log(`coverage: ${metric} ${pct(actual)} ≥ ${pct(floor)}`);
  }
}

process.exit(failed ? 1 : 0);
