#!/usr/bin/env node
/**
 * Keeps `AGENTS.md`'s client-component census honest.
 *
 * The census is a record of which files carry `"use client"` and which browser
 * capability earns it. It went stale for two specs running — 65 files claimed
 * against 104 actual, and every heading naming a directory that had been
 * renamed — because nothing read it. A document nothing reads is a document
 * nothing corrects.
 *
 * This compares the census against the tree and exits non-zero on any
 * disagreement. It verifies the FILE SET only: whether a note's stated reason is
 * still the real reason is a judgement no script can make, and pretending
 * otherwise would be worse than admitting the limit.
 *
 * `--write` reseeds, preserving every existing note. New files arrive with a
 * TODO marker rather than an invented reason — an unexplained entry is visible,
 * a fabricated one is not.
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { dirname, basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// fileURLToPath, not `.pathname`: the repo path contains a space, and
// `.pathname` hands back the percent-encoded form, which fs cannot open.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const AGENTS = join(ROOT, "AGENTS.md");
const START = "## The client-component census";
const END = "## Where configuration lives";
const ROOTS = ["app", "components", "hooks", "lib", "providers"];

/**
 * Walks the tree in-process rather than shelling out to grep.
 *
 * Not portability theatre: the frontend runs on Bun alone with no Node and no
 * assumed userland (FR-065), and a spawn that finds a different `grep` — or
 * none — fails in a way that looks like a census error rather than a missing
 * binary. Reading the files is also exact: `"use client"` must be the FIRST
 * statement to have any effect, so only the opening line counts.
 */
function clientComponents() {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(name)) {
        const first = readFileSync(full, "utf8").split("\n", 1)[0].trim();
        if (
          first === '"use client";' ||
          first === "'use client';" ||
          first === '"use client"' ||
          first === "'use client'"
        ) {
          found.push(relative(ROOT, full));
        }
      }
    }
  };
  for (const r of ROOTS) walk(join(ROOT, r));
  return found.sort();
}

const onDisk = clientComponents();

const doc = readFileSync(AGENTS, "utf8");
const from = doc.indexOf(START);
const to = doc.indexOf(END);
if (from < 0 || to < 0) {
  console.error("census: could not find the section in AGENTS.md");
  process.exit(2);
}
const section = doc.slice(from, to);

// Headings are `**\`dir/\`**`; entries are `- \`name\`` or `- \`name\` — reason`.
const listed = new Map(); // path -> note text after the filename, or ""
let dir = null;
for (const line of section.split("\n")) {
  // Trailing text after the closing `**` is allowed: headings carry notes like
  // "(spec 027)". Anchoring to end-of-line silently dropped those headings and
  // attributed their files to whichever heading came before.
  const heading = /^\*\*`(.+?)`\*\*/.exec(line.trim());
  if (heading) {
    dir = heading[1];
    continue;
  }
  const entry = /^- `([^`]+)`(.*)$/.exec(line.trim());
  if (entry && dir) listed.set(dir + entry[1], entry[2]);
}

const missing = onDisk.filter((f) => !listed.has(f));
const extra = [...listed.keys()].filter((f) => !onDisk.includes(f));

if (!process.argv.includes("--write")) {
  if (missing.length === 0 && extra.length === 0) {
    console.log(`✓ census: ${onDisk.length} client components, all listed`);
    process.exit(0);
  }
  console.error("\n✗ census: AGENTS.md disagrees with the tree\n");
  for (const f of missing) console.error(`  UNLISTED  ${f}`);
  for (const f of extra) console.error(`  GONE      ${f}`);
  console.error(
    '\n  A file gaining `"use client"` pushes its whole subtree into the bundle,\n' +
      "  which is why each one is supposed to name the capability that earns it.\n" +
      "\n  Reseed with:  bun run census --write\n" +
      "  then WRITE THE REASON for each new entry — the script leaves a TODO,\n" +
      "  deliberately, because it cannot know why.\n",
  );
  process.exit(1);
}

/**
 * Names the browser capabilities a file actually uses.
 *
 * Derived, not invented. The census's vocabulary was already "state, a ref, an
 * effect" — a description of what the file reaches for — so reading that back
 * out of the source is exact where a guess would not be.
 *
 * It does NOT answer the question the census exists to ask, which is whether
 * the directive is EARNED: a component using `useState` purely to mirror a prop
 * should lose both. Only a reader can see that. This gets the facts right so the
 * reader is judging the right thing.
 */
function capabilitiesOf(file) {
  const src = readFileSync(join(ROOT, file), "utf8");
  const uses = [
    [/\buseState\b|\buseReducer\b/, "state"],
    [/\buseRef\b/, "a ref"],
    [/\buseEffect\b|\buseLayoutEffect\b/, "an effect"],
    [/\buseTransition\b|\buseOptimistic\b/, "a transition"],
    [/\buseRouter\b|\bredirect\(/, "the router"],
    [/\busePathname\b|\buseSearchParams\b/, "the URL"],
    [/\bnavigator\.|getUserMedia/, "a device API"],
    [/\bwindow\.|\bdocument\./, "the DOM"],
    [/\bonClick=|\bonChange=|\bonSubmit=/, "an event handler"],
    // A function prop cannot cross the server/client boundary, so a component
    // that hands one to a client child must itself be a client component. This
    // is a REAL reason and an easy one to miss: `tenant-staff-table.tsx` touches
    // no browser API at all — it renders no state of its own — and still cannot
    // be a server component, because its column definitions carry render
    // functions. (The example used to be `booth-staff.tsx`, which was deleted
    // on 2026-09-07 with the console's last staff-creation screen.)
    [
      /\bon[A-Z]\w*=\{(?:\(|\w+\b(?!\s*[?:]))/,
      "a callback passed to a client child",
    ],
  ]
    .filter(([re]) => re.test(src))
    .map(([, label]) => label);

  // The honest fallback. "Nothing needs the browser" would be a claim this
  // script cannot support: a file may earn the directive by rendering a
  // client-only primitive from a library, which is invisible here.
  return uses.length
    ? uses.join(", ")
    : "REVIEW: no browser API used directly — check whether a client-only primitive earns it";
}

// --write: regroup everything, carrying existing notes across.
const byDir = new Map();
for (const f of onDisk) {
  const d = dirname(f) + "/";
  if (!byDir.has(d)) byDir.set(d, []);
  byDir.get(d).push(f);
}

const out = [];
for (const d of [...byDir.keys()].sort()) {
  out.push(`**\`${d}\`**`, "");
  for (const f of byDir.get(d)) {
    const note = listed.get(f);
    // An EMPTY note counts as absent, not as a note worth keeping: a bare
    // filename tells a reader nothing, and preserving it would make the entry
    // permanently unexplained.
    const keep = note !== undefined && note.trim() !== "";
    out.push(`- \`${basename(f)}\`${keep ? note : " — " + capabilitiesOf(f)}`);
  }
  out.push("");
}

const head = section.slice(0, section.indexOf("**`"));
writeFileSync(
  AGENTS,
  doc.slice(0, from) + head + out.join("\n") + "\n" + doc.slice(to),
);
console.log(`✓ census: wrote ${onDisk.length} client components to AGENTS.md`);
