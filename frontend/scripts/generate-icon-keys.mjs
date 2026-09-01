// Generates the backend's icon catalog files (spec 009, extended by spec 024).
//
// The file is the single source of truth binding the admin icon picker to
// server-side validation (spec 009, contracts/content-icon-contract.md §3):
// every key the picker can offer must be accepted by the backend's
// validateIcon, which embeds this file via go:embed.
//
// Re-run whenever the lucide-react version changes, and commit the result in
// the same change:
//
//   cd frontend && bun scripts/generate-icon-keys.mjs   (or: node scripts/...)
//
// The catalog-sync unit test (generate-icon-keys.test.ts) fails until the
// checked-in file matches the installed package again.
//
// SPEC 024 adds a SECOND catalog, and the lucide file above stays BYTE-IDENTICAL.
// Merging the two into one file was the obvious shortcut and is wrong: the drift
// test asserts the lucide file EXACTLY equals the installed package's key list,
// and that exact-equality is the whole value of the gate. Two files, two exact
// assertions.
//
// The brand catalog is not derived from its package the way lucide is, because
// it cannot be: react-icons ships no dynamic import map, so every renderable
// brand key must be a static import and therefore real bundle weight. It is
// derived instead from the curated `lib/icons/brand-icons-data.ts`, which is
// the single source for which brand keys exist. See that file for the reasoning.

import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { dynamicIconImports } from "lucide-react/dynamic";

const here = dirname(fileURLToPath(import.meta.url));
const outFile = resolve(
  here,
  "../../backend/internal/event/iconkeys/icon_keys.txt",
);
const brandOutFile = resolve(
  here,
  "../../backend/internal/event/iconkeys/brand_icon_keys.txt",
);

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function assertSlugs(keys, label) {
  const malformed = keys.filter((k) => !SLUG.test(k));
  if (malformed.length > 0) {
    throw new Error(
      `${label} keys violating the contract's slug format: ${malformed.join(", ")}`,
    );
  }
}

// --- lucide: unchanged from spec 009 ----------------------------------------

const keys = Object.keys(dynamicIconImports).sort();
assertSlugs(keys, "lucide");

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, keys.join("\n") + "\n");
console.log(`wrote ${keys.length} icon keys to ${outFile}`);

// --- brand: spec 024 ---------------------------------------------------------
//
// brand-icons-data.ts is plain data, so it is read as text and its `name:`
// entries extracted rather than imported — this script is plain ESM and cannot
// load TypeScript. The unit drift test imports the module properly and asserts
// the generated file matches, so a regex that silently under-matched here would
// be caught there rather than shipping a short catalog.

const brandSource = readFileSync(
  resolve(here, "../lib/icons/brand-icons-data.ts"),
  "utf8",
);
const brandKeys = [...brandSource.matchAll(/\{\s*name:\s*"([^"]+)"/g)]
  .map((m) => m[1])
  .sort();

if (brandKeys.length === 0) {
  throw new Error(
    "no brand keys parsed from brand-icons-data.ts — the file shape changed",
  );
}
assertSlugs(brandKeys, "brand");

const duplicates = brandKeys.filter((k, i) => brandKeys.indexOf(k) !== i);
if (duplicates.length > 0) {
  throw new Error(`duplicate brand keys: ${duplicates.join(", ")}`);
}

writeFileSync(brandOutFile, brandKeys.join("\n") + "\n");
console.log(`wrote ${brandKeys.length} brand icon keys to ${brandOutFile}`);
