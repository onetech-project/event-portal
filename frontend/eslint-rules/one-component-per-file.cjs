/**
 * A file may export at most one React component
 * (spec 018 FR-033a, directory contract §3 rule 5).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why not `react/no-multi-comp`.
 *
 * It counts **declarations**, not **exports**. Measured on this tree before the
 * split: 84 errors, against the 14 files that actually violate FR-033a. The
 * difference is every private sub-component — a `<Row>` used twice inside the
 * table that declares it — which the requirement explicitly permits and which
 * splitting out would make the code worse, not better.
 *
 * What FR-033a is about is what a file *offers*. A contributor looking for
 * `TicketTypeForm` should find a file named for it, not a 673-line module that
 * also happens to export five other things. So this rule counts exports, and
 * an inline helper stays legal however many there are.
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

/**
 * A component is identified by its name, which is the same test React itself
 * applies: capitalised means component, lower-case means function.
 *
 * That makes this a heuristic, and deliberately a loose one — a false negative
 * (a capitalised export that returns a string) costs nothing, while a false
 * positive would refuse a legitimate commit.
 */
function looksLikeComponent(name) {
  return typeof name === "string" && /^[A-Z]/.test(name);
}

/** Whether an initialiser could be a component rather than a constant. */
function isFunctionLike(node) {
  if (!node) return false;
  if (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression"
  ) {
    return true;
  }
  // `export const Card = forwardRef(...)`, `memo(...)`, `styled.div\`…\``  —
  // the wrapped forms this codebase's UI primitives actually use.
  if (node.type === "CallExpression") return true;
  if (node.type === "TaggedTemplateExpression") return true;
  return false;
}

module.exports = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Disallow exporting more than one React component per file",
    },
    schema: [],
    messages: {
      multiple:
        "This file already exports the component '{{first}}'; '{{name}}' is a " +
        "second. Give each exported component its own file named after it " +
        "(spec 018 FR-033a). Components used only inside this file need not " +
        "move — the rule counts exports, not declarations.",
    },
  },

  create(context) {
    /** The first exported component seen, and the nodes that follow it. */
    let first = null;

    function record(node, name) {
      if (!looksLikeComponent(name)) return;
      if (first === null) {
        first = name;
        return;
      }
      context.report({
        node,
        messageId: "multiple",
        data: { first, name },
      });
    }

    return {
      ExportNamedDeclaration(node) {
        const declaration = node.declaration;

        if (declaration?.type === "FunctionDeclaration") {
          record(declaration, declaration.id?.name);
          return;
        }

        if (declaration?.type === "VariableDeclaration") {
          for (const declarator of declaration.declarations) {
            if (
              declarator.id.type === "Identifier" &&
              isFunctionLike(declarator.init)
            ) {
              record(declarator, declarator.id.name);
            }
          }
          return;
        }

        // `export { Foo, Bar }` — a re-export list. Type-only specifiers are
        // not values and cannot be components.
        if (!declaration && node.source === null) {
          for (const specifier of node.specifiers) {
            if (node.exportKind === "type" || specifier.exportKind === "type") {
              continue;
            }
            record(specifier, specifier.exported.name);
          }
        }
      },

      ExportDefaultDeclaration(node) {
        const declaration = node.declaration;
        if (declaration.type === "FunctionDeclaration" && declaration.id) {
          record(declaration, declaration.id.name);
        } else if (declaration.type === "Identifier") {
          record(declaration, declaration.name);
        }
      },
    };
  },
};
