/**
 * Every hook lives under `hooks/`, named for the hook it exports
 * (frontend-architecture-refactor FR-033e-vi, FR-033e-vii; clarified 2026-08-18).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Two halves of one contract, in one rule because they fail together.
 *
 * A hook that sits outside `hooks/` is not findable by the rule a contributor
 * was taught: "hooks are in hooks/". Three did exactly that until this rule
 * existed — `useAction`, `useBlockAction` and `useIsTruncated` lived in
 * `lib/client/` because that is where they were extracted from, not because
 * anyone chose it.
 *
 * And a file whose name does not match its export costs a search: `useEvent`
 * is what the caller writes, so `useEvent.ts` is what they should be able to
 * grep for. This is scoped to `hooks/` on purpose — the rest of the tree is
 * kebab-case, and a rule demanding camelCase everywhere would fail roughly 200
 * files this decision never touched.
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

const path = require("node:path");

/** `useThing`, but not `use` alone and not `used`. */
const HOOK_NAME = /^use[A-Z0-9]/;

/** Test files are named for their subject, not for an export of their own. */
const TEST_FILE = /\.test\.(ts|tsx)$/;

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require hooks to live under hooks/, named for the hook they export",
    },
    schema: [],
    messages: {
      misplaced:
        "'{{name}}' is a hook, so it belongs under 'hooks/' — " +
        "'hooks/{{name}}.ts' if it serves no single domain, or " +
        "'hooks/<domain>/{{name}}.ts' if it does (frontend-architecture-refactor FR-033e-vi). " +
        "A hook somewhere else is not findable by the rule everyone was taught.",
      misnamed:
        "This file exports '{{name}}' but is called '{{basename}}'. A file " +
        "under 'hooks/' is named for its hook, in camelCase, so the name a " +
        "caller writes is the name they can grep for (frontend-architecture-refactor FR-033e-vii). " +
        "Rename it to '{{name}}{{ext}}'.",
    },
  },

  create(context) {
    const filename = context.filename ?? context.getFilename();
    const base = path.basename(filename);
    const ext = path.extname(base);
    const stem = base.slice(0, -ext.length);

    // Normalised so the check reads the same on any platform.
    const relative = filename.split(path.sep).join("/");
    const inHooks = /(^|\/)hooks\//.test(relative);

    if (TEST_FILE.test(base)) return {};

    /** The exported hook names this file declares. */
    function check(node, name) {
      if (typeof name !== "string" || !HOOK_NAME.test(name)) return;

      if (!inHooks) {
        context.report({ node, messageId: "misplaced", data: { name } });
        return;
      }

      if (stem !== name) {
        context.report({
          node,
          messageId: "misnamed",
          data: { name, basename: base, ext },
        });
      }
    }

    return {
      // export function useThing() {}
      "ExportNamedDeclaration > FunctionDeclaration"(node) {
        check(node, node.id?.name);
      },
      // export const useThing = ...
      "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator"(
        node,
      ) {
        check(node, node.id?.name);
      },
    };
  },
};
