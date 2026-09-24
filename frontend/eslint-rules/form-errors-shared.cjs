/**
 * A refusal is read through the shared piece, or not at all
 * (spec 026 FR-016b, FR-016c; contracts/refusals.md §4).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why this needs a custom rule at all.
 *
 * On 2026-09-17 a ticket save showed NOTHING: the API's field errors were filed
 * under names no input carries, the form set them on inputs it did not render,
 * and the message had been dropped for having field errors at all. An audit of
 * every form found the same silence, or a generic line, or a message rendered
 * behind a dialog's backdrop, on two dozen more — each form having decided for
 * itself which parts of a refusal to read, and each losing a different part.
 *
 * The fix was one piece every form goes through (`useFormErrors`,
 * `splitFormErrors`, and — until toasts replaced it on 2026-09-24 —
 * `FormErrorAlert`). This rule is what keeps the NEXT form on
 * it, because nothing about a form that reads `result.message` alone looks wrong
 * until the API refuses it for a field.
 *
 * TWO CONDITIONS, because a form can lose a refusal two ways:
 *
 *   A. Reading `fieldErrors` itself. Anything that does is choosing which names
 *      to show, which is the decision the shared piece exists to make once.
 *
 *   B. A client module that uses a server action's result without importing the
 *      shared piece or a hook that hosts it. That is the form that reads only
 *      `.message` — the registration form did, and a guest whose date of birth
 *      was refused was told "Something went wrong".
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

/** True when the file opens with a `"use client"` directive. */
function isClientFile(sourceCode) {
  for (const statement of sourceCode.ast.body) {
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
 * Files that may read `fieldErrors`: the shared piece itself, the translation
 * that builds it (`lib/server/**`, `services/**`), the type that declares it,
 * and tests, which assert on it.
 */
const MAY_READ_FIELD_ERRORS = [
  /\/lib\/form-errors\.ts$/,
  /\/hooks\/useFormErrors\.ts$/,
  /\/lib\/server\//,
  /\/services\//,
  /\/lib\/action-state\.ts$/,
  /\.test\.tsx?$/,
  /\/__test__\//,
  /\/eslint-rules\//,
];

/** Imports that satisfy condition B on their own. */
const SHARED_PIECE = ["@/hooks/useFormErrors", "@/lib/form-errors"];

function isServiceImport(specifier) {
  return typeof specifier === "string" && specifier.startsWith("@/services/");
}

/**
 * Whether a call's RESULT is used.
 *
 * `await forgetVisitor();` and `void save();` discard it, so there is no refusal
 * to lose. Anything else — assigned, returned, awaited into a variable, passed
 * on — is a result somebody reads.
 */
function resultIsUsed(call) {
  let node = call;
  while (node.parent && node.parent.type === "AwaitExpression") {
    node = node.parent;
  }
  const parent = node.parent;
  if (!parent) return false;
  if (parent.type === "ExpressionStatement") return false;
  if (parent.type === "UnaryExpression" && parent.operator === "void") {
    return false;
  }
  return true;
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Require forms to read a server action's refusal through the shared form-error piece",
    },
    schema: [
      {
        type: "object",
        properties: {
          hosts: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      readsFieldErrors:
        "Read a refusal's field errors through `useFormErrors` or " +
        "`splitFormErrors`, not directly. A form that picks which names to " +
        "show is how a refusal filed under another name went unseen " +
        "(spec 026 FR-016c).",
      unsharedResult:
        "'{{name}}' is a server action whose result is used here, but this " +
        "module imports neither `@/hooks/useFormErrors`, `@/lib/form-errors` " +
        "nor a hook that hosts them. A form that reads only `.message` shows " +
        "nothing when the API refuses a field (spec 026 FR-016b, FR-016c).",
    },
  },

  create(context) {
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    const filename = (context.filename ?? context.getFilename()).replaceAll(
      "\\",
      "/",
    );
    const options = context.options[0] ?? {};
    const allowed = new Set([...SHARED_PIECE, ...(options.hosts ?? [])]);

    const mayReadFieldErrors = MAY_READ_FIELD_ERRORS.some((pattern) =>
      pattern.test(filename),
    );
    const client = isClientFile(sourceCode);

    const actions = new Set();
    let importsSharedPiece = false;
    const usedCalls = [];

    return {
      // ── Condition A ────────────────────────────────────────────────────────
      MemberExpression(node) {
        if (mayReadFieldErrors || node.computed) return;
        if (
          node.property.type === "Identifier" &&
          node.property.name === "fieldErrors"
        ) {
          context.report({
            node: node.property,
            messageId: "readsFieldErrors",
          });
        }
      },
      ObjectPattern(node) {
        if (mayReadFieldErrors) return;
        for (const property of node.properties) {
          if (
            property.type === "Property" &&
            !property.computed &&
            property.key.type === "Identifier" &&
            property.key.name === "fieldErrors"
          ) {
            context.report({
              node: property.key,
              messageId: "readsFieldErrors",
            });
          }
        }
      },

      // ── Condition B ────────────────────────────────────────────────────────
      ImportDeclaration(node) {
        const specifier = node.source.value;
        if (allowed.has(specifier)) importsSharedPiece = true;
        if (!client || !isServiceImport(specifier)) return;
        if (node.importKind === "type") return;
        for (const imported of node.specifiers) {
          if (imported.importKind === "type") continue;
          actions.add(imported.local.name);
        }
      },
      CallExpression(node) {
        if (!client) return;
        if (node.callee.type !== "Identifier") return;
        if (!actions.has(node.callee.name)) return;
        if (resultIsUsed(node)) usedCalls.push(node);
      },
      "Program:exit"() {
        if (!client || importsSharedPiece) return;
        for (const call of usedCalls) {
          context.report({
            node: call,
            messageId: "unsharedResult",
            data: { name: call.callee.name },
          });
        }
      },
    };
  },
};
