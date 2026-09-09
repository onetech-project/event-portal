/**
 * A unit test sits beside the file it targets
 * (spec 018 FR-034, directory contract §3 rule 6 and §5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * What this can and cannot check.
 *
 * ESLint sees one file at a time and has no index of the project, so it cannot
 * verify that a test actually exercises its neighbour — only that the neighbour
 * exists. That is the half worth having: the failure this guards against is a
 * test being moved, or its subject being renamed or deleted, and the test
 * quietly staying behind in a directory that no longer explains it.
 *
 * A test whose subject has vanished is worse than no test. It still runs, still
 * passes, and still reads as coverage of something that is not there.
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

/**
 * The extensions a subject may have.
 *
 * `.mjs` and `.cjs` are in the list because of a real false positive this rule
 * produced on its first run: `scripts/generate-icon-keys.test.ts` guards
 * `scripts/generate-icon-keys.mjs`, which is a build script rather than a
 * TypeScript module. A colocation rule that only recognises the extensions it
 * expects reports a correctly-placed test as an orphan.
 */
const SUBJECT_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "Require a unit test to sit beside the file it targets",
    },
    schema: [],
    messages: {
      orphan:
        "No subject beside this test: expected '{{expected}}' in the same " +
        "directory. A unit test lives next to the file it targets (spec 018 " +
        "FR-034). If the subject moved, move the test with it; if it was " +
        "deleted, this test no longer covers anything.",
    },
  },

  create(context) {
    const filename = context.filename ?? context.getFilename();
    const base = path.basename(filename);

    const match = /^(.+)\.test\.(ts|tsx|js|jsx)$/.exec(base);
    if (!match) return {};

    const directory = path.dirname(filename);

    /**
     * A qualifier between the subject and `.test` is allowed, so one subject
     * may have more than one test file: `page.tsx` is covered by
     * `page.test.tsx` and `page.registration.test.tsx` alike.
     *
     * Without this, rules 4 and 6 contradict each other. The 500-line ceiling
     * says a 1,200-line test file must be split; a colocation rule permitting
     * exactly one test per subject says it cannot be. The qualifier resolves it
     * in the direction that keeps both: split freely, stay beside the subject.
     */
    const candidates = [];
    let stem = match[1];
    candidates.push(stem);
    while (stem.includes(".")) {
      stem = stem.slice(0, stem.lastIndexOf("."));
      candidates.push(stem);
    }

    const found = candidates.some((candidate) =>
      SUBJECT_EXTENSIONS.some((extension) =>
        fs.existsSync(path.join(directory, candidate + extension)),
      ),
    );
    if (found) return {};

    const subject = candidates[candidates.length - 1];

    return {
      // Reported once, against the whole file, because the fault is where the
      // file is rather than anything in it.
      Program(node) {
        context.report({
          node,
          messageId: "orphan",
          data: { expected: `${subject}.ts(x)` },
        });
      },
    };
  },
};
