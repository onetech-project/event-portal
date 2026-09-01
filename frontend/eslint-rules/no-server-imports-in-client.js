/**
 * `lib/server/**` must be unreachable from any client component
 * (spec 018 FR-029, directory contract §3 rule 1).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why this needs a custom rule at all.
 *
 * The client boundary is a **directive, not a directory**. `"use client"` can
 * appear at the top of any file anywhere in the tree, so no path-based rule —
 * and `import/no-restricted-paths` is entirely path-based — can express
 * "whatever this file's location, it runs in a browser, so it may not reach the
 * server helpers."
 *
 * What it is protecting: `lib/server/` holds the API address, the session
 * cookie reader, and the only code that attaches the admin credential to a
 * request. A client component importing any of it does not merely break at
 * runtime — under a bundler that resolves the import, it ships that module's
 * constants into JavaScript served to every visitor.
 *
 * Note this is a lint rule and not the security boundary. `server-only` and the
 * framework's own client/server graph are. This exists so the mistake is
 * refused at commit time by a message naming the rule, rather than at build
 * time by an error that reads like a bundler bug.
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

/** True when the file opens with a `"use client"` directive. */
function isClientFile(sourceCode) {
  for (const statement of sourceCode.ast.body) {
    // Directives must precede all other statements, so the first non-directive
    // ends the search.
    if (
      statement.type !== "ExpressionStatement" ||
      statement.expression.type !== "Literal" ||
      typeof statement.expression.value !== "string"
    ) {
      return false;
    }
    if (statement.expression.value === "use client") return true;
  }
  return false;
}

/**
 * Whether a specifier addresses `lib/server/`.
 *
 * Both spellings are checked because both are used in this tree: the `@/`
 * alias, and relative paths from inside `lib/` itself.
 */
function pointsAtServerLib(specifier) {
  return (
    specifier === "@/lib/server" ||
    specifier.startsWith("@/lib/server/") ||
    /(^|\/)\.\.?\/(\.\.\/)*server\//.test(specifier) ||
    /^\.\.?\/server\//.test(specifier)
  );
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow importing lib/server from a file carrying the 'use client' directive",
    },
    schema: [],
    messages: {
      serverInClient:
        "'{{specifier}}' is server-only, and this file carries \"use client\". " +
        "Move the read into a server component or a route handler and pass the " +
        "result down as a prop (spec 018 FR-029).",
    },
  },

  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    if (!isClientFile(sourceCode)) return {};

    function check(node, specifier) {
      if (typeof specifier === "string" && pointsAtServerLib(specifier)) {
        context.report({
          node,
          messageId: "serverInClient",
          data: { specifier },
        });
      }
    }

    return {
      ImportDeclaration(node) {
        check(node, node.source.value);
      },
      // `await import("@/lib/server/api")` evades a plain ImportDeclaration
      // check and would ship exactly the same module.
      ImportExpression(node) {
        if (node.source.type === "Literal") check(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node, node.source.value);
      },
      ExportAllDeclaration(node) {
        if (node.source) check(node, node.source.value);
      },
    };
  },
};
