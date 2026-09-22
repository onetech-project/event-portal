#!/usr/bin/env node
/**
 * Every route's rendering mode, asserted against a committed list
 * (frontend-architecture-refactor FR-024h, SC-052).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why this exists, and why it is not a test.
 *
 * This project has gates for most things: `cmd/api/architecture_test.go` for
 * domain imports, five ESLint rules for structure, a Playwright suite for
 * behaviour. It had none for rendering mode, and the acceptance suite cannot be
 * extended to cover it — a prerendered shell and a per-request render deliver
 * identical markup to an identical browser, so there is nothing for a browser
 * assertion to see.
 *
 * The cost of that gap was measured: one line in `app/layout.tsx` rendered a
 * component that called `connection()`, every one of the 38 routes reported `ƒ`,
 * and it survived months of green builds, green lint and a green acceptance
 * suite because the only symptom was a letter in output nobody read.
 *
 * ── Why the build's stdout and not the manifest ───────────────────────────────
 *
 * `.next/prerender-manifest.json` looks like the better source — it is JSON, it
 * is stable, and it carries a `renderingMode` per route. It cannot be used for
 * the distinction that matters: with Cache Components on it reports
 * `PARTIALLY_STATIC` for EVERY prerendered route, including the four that the
 * build reports as fully static `○`. Checked against this build; `/tickets`
 * reads `PARTIALLY_STATIC` in the manifest and `○` in the table.
 *
 * The manifest is still used, for the one thing it answers unambiguously:
 * whether a route was prerendered at all. A route in neither `routes` nor
 * `dynamicRoutes` is `ƒ`.
 *
 * ── Why a list rather than a rule ─────────────────────────────────────────────
 *
 * The correct mode for a route is a decision, not a computation. Making the list
 * the thing that has to change turns a silent regression into a diff somebody
 * has to justify — which is exactly what was missing.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Usage:
 *   bun run build:check               # build, then assert
 *   bun run build:check -- --write    # build, then RESEED the list
 *
 * ALWAYS THROUGH `bun run`, NEVER `node scripts/…` and never a bare
 * `bun scripts/…`. This spawns `node_modules/.bin/next`, whose shebang is
 * `#!/usr/bin/env node`, and there is no Node in this toolchain (FR-065). Only
 * `bun run` puts the local binaries — Bun's own `node` shim among them — on
 * PATH, so any other spelling dies with `env: 'node': No such file or
 * directory` and an exit 127 that reads as a broken build rather than a broken
 * invocation.
 */

import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const LIST = join(here, "route-modes.json");

/** The glyphs Next prints, mapped to the names the committed list uses. */
const GLYPHS = new Map([
  ["○", "static"],
  ["◐", "partial"],
  ["ƒ", "dynamic"],
  ["●", "ssg"],
]);

/**
 * Pulls `glyph /route` pairs out of the build's route table.
 *
 * Deliberately tolerant of the box-drawing characters and the trailing
 * revalidate/expire columns, and deliberately strict about the glyph: a line
 * without one is a continuation row (a prerendered param, a nested chunk) and is
 * not a route's mode.
 */
function parseModes(output) {
  const modes = new Map();
  for (const line of output.split("\n")) {
    const match = line.match(/^[┌├└│\s]*([○◐ƒ●])\s+(\/\S*)/u);
    if (!match) continue;
    const [, glyph, route] = match;
    // `/_not-found` IS this application's — `app/not-found.tsx` — and SC-052
    // names it, so it belongs in the list. `/_global-error` has no file here
    // (the framework supplies its own) and `/favicon.ico` is an asset; neither
    // is a route anyone can regress.
    if (route === "/_global-error" || route === "/favicon.ico") continue;
    modes.set(route, GLYPHS.get(glyph));
  }
  return modes;
}

function runBuild() {
  return new Promise((resolve, reject) => {
    // THROUGH `bun --bun`, MATCHING package.json's `build` EXACTLY. Spawning
    // `node_modules/.bin/next` directly does not pin a runtime: that file
    // carries a `#!/usr/bin/env node` shebang, so on any machine with node on
    // PATH the kernel hands the build to Node, while the shipped build
    // (`bun --bun next build`, and a Dockerfile image with no node in it at
    // all) runs on Bun. This gate asserts and reseeds `route-modes.json`, so
    // an unpinned spawn would pin every route's rendering mode from a build
    // that is not the one that ships. Git hooks are where that bites: husky
    // puts nvm's node on PATH there and nowhere else.
    const build = spawn("bun", ["--bun", "next", "build"], {
      cwd: join(here, ".."),
      env: process.env,
    });

    let output = "";
    const capture = (chunk) => {
      const text = chunk.toString();
      output += text;
      // Pass the build through so this replaces `next build` rather than hiding
      // it. A check that swallows the build's own output would be worse than
      // the gap it closes.
      process.stdout.write(text);
    };

    build.stdout.on("data", capture);
    build.stderr.on("data", capture);
    build.on("error", reject);
    build.on("close", (code) => {
      if (code !== 0) reject(new Error(`next build exited ${code}`));
      else resolve(output);
    });
  });
}

const write = process.argv.includes("--write");
const output = await runBuild();
const actual = parseModes(output);

if (actual.size === 0) {
  console.error(
    "\n✗ route-modes: no route table found in the build output.\n" +
      "  The build succeeded, so this is a parser problem, not a rendering one —\n" +
      "  Next has probably changed how it prints the table. Fix the parser rather\n" +
      "  than deleting the check.",
  );
  process.exit(1);
}

if (write) {
  const seeded = {
    $comment: [
      "Every route's expected rendering mode (FR-024h, SC-052).",
      "static  = prerendered entirely; no request-time read anywhere in its tree.",
      "partial = static shell with request-time regions streamed behind <Suspense>.",
      "dynamic = nothing prerenderable. Correct for route handlers, a DEFECT for a page:",
      "          it means no boundary let anything be built ahead of time (FR-024g).",
      "Regenerate with: bun run build:check -- --write",
      "Do not regenerate to silence a failure. The diff is the point.",
    ],
    routes: Object.fromEntries(
      [...actual].sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
  writeFileSync(LIST, JSON.stringify(seeded, null, 2) + "\n");
  console.log(`\n✓ route-modes: wrote ${actual.size} routes to ${LIST}`);
  process.exit(0);
}

const expected = new Map(
  Object.entries(JSON.parse(readFileSync(LIST, "utf8")).routes),
);

const changed = [];
const added = [];
const removed = [];

for (const [route, mode] of actual) {
  if (!expected.has(route)) added.push(`${route} (${mode})`);
  else if (expected.get(route) !== mode)
    changed.push(`${route}: expected ${expected.get(route)}, built ${mode}`);
}
for (const route of expected.keys()) {
  if (!actual.has(route)) removed.push(`${route} (was ${expected.get(route)})`);
}

if (changed.length === 0 && added.length === 0 && removed.length === 0) {
  console.log(
    `\n✓ route-modes: ${actual.size} routes match the committed list.`,
  );
  process.exit(0);
}

console.error(
  "\n✗ route-modes: the build disagrees with scripts/route-modes.json\n",
);
for (const line of changed) console.error(`  CHANGED  ${line}`);
for (const line of added) console.error(`  NEW      ${line}`);
for (const line of removed) console.error(`  MISSING  ${line}`);
console.error(
  "\n  A page that became `dynamic` is the one to look at first: it means nothing\n" +
    "  in it could be prerendered, which is a <Suspense> boundary in the wrong\n" +
    "  place (FR-024g) — not a property of the route. Check whether a request-time\n" +
    "  read moved above a boundary, or into a layout, or into app/layout.tsx.\n\n" +
    "  If the change is intended, reseed with:\n" +
    "    bun run build:check -- --write\n" +
    "  and let the diff be reviewed. That is the mechanism, not a workaround.",
);
process.exit(1);
