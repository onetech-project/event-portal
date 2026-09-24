import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Nothing in this application caches a response (spec 032 FR-017, research R18).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Every image the store holds reaches a page as a SIGNED link, valid for a week
 * and handed out again for six days. The API decides when a link is renewed; a
 * render cached here would keep serving one after that, and past its expiry the
 * image simply stops loading — on the listing, the detail page, the header —
 * with nothing in any log to say why.
 *
 * The links travel inside ordinary event payloads (`logo_url`, `banner_url`),
 * so no search for those names can tell a harmless cache from a harmful one.
 * The markers are therefore banned OUTRIGHT, in every file that ships. None
 * exists today; this keeps it that way. A page that one day genuinely needs a
 * cache must first show that no signed link can reach it, and then change this
 * test in the same review.
 *
 * It matches DIRECTIVE SYNTAX, not substrings: the site footer's comment that
 * recalls a `"use cache"` directive is history, not a directive.
 *
 * It sits beside `api.ts` because every signed link enters the application
 * through it: what this forbids is caching any response that module returns.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const ROOT = path.join(import.meta.dirname, "..", "..");
const SCANNED = ["app", "lib", "components"];

const MARKERS: { name: string; pattern: RegExp; directive?: boolean }[] = [
  {
    name: '"use cache" directive',
    pattern: /^\s*(["'])use cache(:[^"']*)?\1;?\s*$/,
    directive: true,
  },
  {
    name: "export const revalidate",
    pattern: /\bexport\s+const\s+revalidate\b/,
  },
  { name: "revalidate: option", pattern: /\brevalidate\s*:/ },
  { name: "cacheLife(", pattern: /\bcacheLife\s*\(/ },
  { name: "cacheTag(", pattern: /\bcacheTag\s*\(/ },
  { name: "unstable_cache(", pattern: /\bunstable_cache\s*\(/ },
  { name: "force-cache", pattern: /force-cache/ },
];

/** A line that is only comment: `//`, `/*`, or a `*` continuation. */
function isComment(line: string): boolean {
  return /^\s*(\/\/|\/\*|\*)/.test(line);
}

/** The markers on one line, by name. A directive is matched on the whole line. */
function markersIn(line: string): string[] {
  if (isComment(line)) return [];
  return MARKERS.filter((m) => m.pattern.test(line)).map((m) => m.name);
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const shipped = SCANNED.flatMap((dir) => walk(path.join(ROOT, dir)))
  .map((file) => path.relative(ROOT, file))
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));

describe("no response cache can keep a signed link past its life (FR-017)", () => {
  it("scans the application", () => {
    // A walker that silently found nothing would pass forever.
    expect(shipped.length).toBeGreaterThan(100);
  });

  it("finds no caching marker in any shipped file", () => {
    const offending = shipped.flatMap((file) =>
      fs
        .readFileSync(path.join(ROOT, file), "utf8")
        .split("\n")
        .flatMap((line, i) =>
          markersIn(line).map((m) => `${file}:${i + 1} ${m}`),
        ),
    );

    expect(
      offending,
      "a cached render keeps serving a signed link after it is renewed",
    ).toEqual([]);
  });
});

describe("what counts as a marker", () => {
  it("recognises each one in the syntax it is written in", () => {
    expect(markersIn('"use cache";')).toEqual(['"use cache" directive']);
    expect(markersIn("  'use cache'")).toEqual(['"use cache" directive']);
    expect(markersIn('"use cache: remote"')).toEqual(['"use cache" directive']);
    expect(markersIn("export const revalidate = 60;")).toEqual([
      "export const revalidate",
    ]);
    expect(markersIn("fetch(url, { next: { revalidate: 300 } })")).toEqual([
      "revalidate: option",
    ]);
    expect(markersIn("  cacheLife('hours');")).toEqual(["cacheLife("]);
    expect(markersIn("cacheTag(`event-${id}`)")).toEqual(["cacheTag("]);
    expect(markersIn("const read = unstable_cache(load);")).toEqual([
      "unstable_cache(",
    ]);
    expect(markersIn('fetch(url, { cache: "force-cache" })')).toEqual([
      "force-cache",
    ]);
  });

  it("ignores prose, comments and the cache-busting calls this app does use", () => {
    // The site footer's history note, verbatim.
    expect(
      markersIn(' * and was resolved with a `"use cache"` directive.'),
    ).toEqual([]);
    expect(markersIn('const note = "we use cache headers";')).toEqual([]);
    expect(
      markersIn("// next: { revalidate: 60 } was tried and removed"),
    ).toEqual([]);
    expect(markersIn("revalidatePath(`/events/${slug}`);")).toEqual([]);
    expect(markersIn('revalidateTag("events");')).toEqual([]);
    expect(markersIn('fetch(url, { cache: "no-store" })')).toEqual([]);
  });
});
