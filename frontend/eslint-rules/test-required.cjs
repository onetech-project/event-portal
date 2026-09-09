/**
 * Every source module has a unit test beside it
 * (frontend-architecture-refactor FR-058, directory contract §4c).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * The inverse of `test-colocation`, and it exists because COVERAGE CANNOT SEE
 * THIS.
 *
 * The unit runner reports only files a test loaded, so a module with no test at
 * all is not counted at zero — it is absent from the report entirely, and the
 * coverage figure goes UP as untested modules multiply. Depth is measured by the
 * coverage floor; breadth can only be measured here.
 *
 * Together the two rules say: no test without a subject, no subject without a
 * test.
 *
 * What this can and cannot check, in the same terms its sibling uses: ESLint
 * sees one file at a time, so it can confirm a test file EXISTS beside a module
 * and never that the file tests anything. That is still the half worth having —
 * the failure it guards is a module arriving with no test at all, which is
 * invisible everywhere else.
 *
 * ONE EXEMPTION IS BEHAVIOURAL RATHER THAN POSITIONAL: a server component under
 * `app/` is exempt, and a client component under `app/` is not. See
 * `isServerComponentUnderApp` for why the boundary sits there and why it is
 * decided by the `"use client"` directive rather than by a filename.
 *
 * It also only bites where the linter looks. The commit hook runs ESLint through
 * lint-staged, which passes STAGED FILES ONLY, so a module already on the
 * baseline stays unexamined until someone touches it. The whole-tree invocation
 * is where the baseline earns its keep.
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** The frontend root, derived from this file rather than from the cwd. */
const FRONTEND_ROOT = path.join(__dirname, "..");

const baselineFile = require("./untested-baseline.json");
const baseline = new Set(baselineFile.modules);

/**
 * Glob exemptions, each compiled once at load.
 *
 * A pattern is a BLUNT instrument and is treated as one. Unlike an exact
 * entry, it absorbs every future module that matches it — a new untested file
 * under a pattern is never reported, which is precisely the hole the exact list
 * exists to close. So each one must carry a `reason`, and a pattern without one
 * is refused at load rather than honoured silently: a nameless exemption is an
 * exemption nobody can review.
 *
 * Prefer a rule over a pattern whenever the category is definable in code, the
 * way `isServerComponentUnderApp` defines one. A rule states its category once,
 * is testable, and cannot be widened by editing a data file.
 */
const patterns = (baselineFile.patterns ?? []).map((entry) => {
  if (!entry || typeof entry.pattern !== "string" || !entry.reason) {
    throw new Error(
      "untested-baseline.json: every pattern needs a non-empty `reason`; " +
        `got ${JSON.stringify(entry)}`,
    );
  }
  return { source: entry.pattern, regexp: globToRegExp(entry.pattern) };
});

/**
 * Compiles a glob to an anchored regular expression.
 *
 * Deliberately small, and deliberately not a dependency: it supports exactly
 * `**` (any number of path segments), `*` (anything within one segment) and
 * `?` (one character within one segment). Everything else is escaped literally,
 * so a pattern cannot smuggle regex syntax past the reader who reviews it —
 * `components/(admin|ui)/**` matches a directory named `(admin|ui)` and nothing
 * else, which is the reading a person would give it.
 */
function globToRegExp(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        // `**/` crosses segments and may also match nothing at all, so
        // `a/**/b.ts` matches `a/b.ts` as well as `a/x/y/b.ts`.
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
      continue;
    }
    if (c === "?") {
      out += "[^/]";
      continue;
    }
    out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/**
 * Every list-shaped exemption now lives in `untested-baseline.json`, so
 * exempting a directory never means editing this file.
 *
 * The one exemption that stayed in code is `isServerComponentUnderApp` below,
 * and it stayed because it is not a list: it is decided by reading the file for
 * a `"use client"` directive, which no glob can express. That shape is
 * preferred wherever a category is definable in code — a rule states its
 * category once, is testable, and cannot be widened by editing a data file.
 */

/**
 * A server component in the ROUTE TREE is the acceptance tier's subject, not
 * this one's.
 *
 * ── Why the split falls here ─────────────────────────────────────────────────
 * A server component under `app/` renders on the server, reads through
 * `lib/server/`, and returns markup. A unit test of one either mocks the whole
 * data layer — proving the mock returns what the mock was told to return — or
 * renders a tree whose every interesting behaviour lives in the client
 * components below it. Neither is coverage. Its real subject is the assembled
 * page in a real browser, which `__test__/` already drives.
 *
 * ── Why the route tree and not every server component ────────────────────────
 * A shared component outside `app/` that happens to render on the server is a
 * function from props to markup: meaningful in isolation, cheap to test, and a
 * helper in everything but name. The tier split is about PAGES — assembled from
 * data, reached by a URL, and meaningless without both.
 *
 * ── Why the directive and not a filename glob ────────────────────────────────
 * `"use client"` is what actually decides which side of the boundary a file is
 * on. A `page.tsx` glob would be wrong in both directions: it would exempt
 * `checkout/page.tsx`, which IS a client component holding real behaviour, and
 * miss any server component not named `page`. This is also why the exemption
 * cannot live in the JSON config with the others — it is computed, not listed.
 *
 * ── Why `.tsx` only ──────────────────────────────────────────────────────────
 * Route handlers are `route.ts`, and they still require tests: they are the
 * application's HTTP surface, holding query parsing, paging limits and session
 * refusal that the acceptance suite walks only along its happy paths.
 * Restricting this to `.tsx` keeps them in scope, and it holds because every
 * component under `app/` is `.tsx` and every `.ts` there is a route handler.
 * ─────────────────────────────────────────────────────────────────────────────
 */
function isServerComponentUnderApp(relative, filename) {
  if (!relative.startsWith("app/") || !relative.endsWith(".tsx")) return false;

  let source;
  try {
    source = fs.readFileSync(filename, "utf8");
  } catch {
    // Unreadable: fall through to requiring a test. Failing closed here means
    // the worst case is a rule that asks for a test it did not need, never one
    // that silently stops asking.
    return false;
  }

  // Anywhere in the file rather than strictly the first statement: the
  // directive must lead the module to work at all, so a file containing it is a
  // client component, and a stricter check would only differ on code that is
  // already broken.
  return !/^\s*["']use client["']/m.test(source);
}

const SUBJECT_EXTENSIONS = [".ts", ".tsx"];

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "Require a unit test to sit beside every source module",
    },
    schema: [],
    messages: {
      untested:
        "No test beside this module: expected '{{expected}}' in the same " +
        "directory. Coverage cannot see an untested module — it drops out of " +
        "the report rather than counting as zero — so this rule is the only " +
        "thing that can (frontend-architecture-refactor FR-058). If a unit test is genuinely " +
        "the wrong tier for this file, add it to eslint-rules/untested-baseline.json " +
        "with a reason.",
    },
  },

  create(context) {
    const filename = context.filename ?? context.getFilename();
    const base = path.basename(filename);
    const extension = path.extname(base);

    if (!SUBJECT_EXTENSIONS.includes(extension)) return {};

    // A test file is not a subject. This one stays in code rather than joining
    // the config: it is not an exemption, it is how the rule decides what it is
    // even looking at, and making it editable would let someone switch the rule
    // off by redefining what counts as a test.
    if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(base)) return {};

    // Relative to the FRONTEND ROOT, never to the working directory.
    //
    // `process.cwd()` is whatever launched ESLint, and that is not one thing:
    // the package scripts run from `frontend/`, but an editor's ESLint
    // integration commonly runs from the repository root. Anchored to the cwd,
    // every path here gained a `frontend/` prefix under an editor — so the
    // `app/` check, all 18 glob patterns AND the 99-entry baseline silently
    // matched nothing, and the editor reported an error on every exempt module
    // while the commit hook reported none.
    //
    // This file's own location is the fixed point: `eslint-rules/` sits at the
    // frontend root, so its parent is the root whatever the cwd is.
    const relative = path
      .relative(FRONTEND_ROOT, filename)
      .split(path.sep)
      .join("/");

    if (patterns.some(({ regexp }) => regexp.test(relative))) return {};
    if (isServerComponentUnderApp(relative, filename)) return {};

    // The baseline: modules that existed with no test when the rule landed. It
    // may shrink and MUST NOT grow.
    if (baseline.has(relative)) return {};

    const directory = path.dirname(filename);
    const stem = base.slice(0, -extension.length);

    // A qualifier between the subject and `.test` is allowed, mirroring
    // `test-colocation`: `page.tsx` is covered by `page.test.tsx` and by
    // `page.registration.test.tsx` alike, so a file split at the 500-line
    // ceiling still satisfies both rules.
    let siblings;
    try {
      siblings = fs.readdirSync(directory);
    } catch {
      return {};
    }
    const covered = siblings.some((entry) =>
      new RegExp(
        `^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\..+)?\\.test\\.(ts|tsx)$`,
      ).test(entry),
    );
    if (covered) return {};

    return {
      Program(node) {
        /**
         * A module that exports only TYPES has no runtime behaviour to
         * exercise, which is the same reason FR-057 excludes `types/**` and
         * `*.d.ts` from coverage. Detected from the syntax rather than the
         * filename, because these are ordinary `.ts` files sitting among
         * modules that do have behaviour — `lib/action-state.ts` is the shape.
         */
        const hasRuntimeExport = node.body.some((statement) => {
          if (statement.type === "ExportDefaultDeclaration") return true;
          if (statement.type === "ExportAllDeclaration") return true;
          if (statement.type !== "ExportNamedDeclaration") return false;
          if (statement.exportKind === "type") return false;
          if (statement.declaration) {
            return (
              statement.declaration.type !== "TSTypeAliasDeclaration" &&
              statement.declaration.type !== "TSInterfaceDeclaration"
            );
          }
          return (statement.specifiers ?? []).some(
            (specifier) => specifier.exportKind !== "type",
          );
        });
        if (!hasRuntimeExport) return;

        context.report({
          node,
          messageId: "untested",
          data: { expected: `${stem}.test${extension}` },
        });
      },
    };
  },
};
