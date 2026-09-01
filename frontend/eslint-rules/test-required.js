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
 * It also only bites where the linter looks. The commit hook runs ESLint through
 * lint-staged, which passes STAGED FILES ONLY, so a module already on the
 * baseline stays unexamined until someone touches it. The whole-tree invocation
 * is where the baseline earns its keep.
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

const baseline = new Set(require("./untested-baseline.json").modules);

/**
 * Excluded for the same reasons FR-057 excludes them from coverage, and the list
 * is deliberately the same list: a unit test of these would be theatre, and the
 * acceptance suite is their real coverage. Two copies of one list is two lists
 * that drift.
 */
const EXEMPT_BASENAMES = new Set([
  "loading.tsx",
  "layout.tsx",
  "error.tsx",
  "not-found.tsx",
  "global-error.tsx",
  "template.tsx",
  "default.tsx",
]);

const EXEMPT_PREFIXES = [
  "types/",
  "scripts/",
  "eslint-rules/",
  "__test__/",
  "lib/test/",
  "public/",
];

/** The unit tier's own preload is harness, not subject — like `lib/test/**`. */
const EXEMPT_FILES = new Set(["bun-test.setup.ts"]);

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
    if (base.endsWith(".d.ts")) return {};
    if (/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(base)) return {};
    if (EXEMPT_BASENAMES.has(base)) return {};
    if (base.includes(".config.")) return {};
    if (base.endsWith("-data.ts")) return {};

    const relative = path
      .relative(process.cwd(), filename)
      .split(path.sep)
      .join("/");
    if (EXEMPT_PREFIXES.some((prefix) => relative.startsWith(prefix)))
      return {};
    if (EXEMPT_FILES.has(relative)) return {};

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
