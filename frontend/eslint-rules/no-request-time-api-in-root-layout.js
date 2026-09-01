/**
 * The root layout may not reach for a request-time API
 * (frontend-architecture-refactor FR-023a, FR-023b).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why this is worth a rule of its own, when the mistake is one line.
 *
 * `cookies()`, `headers()`, `draftMode()` and `connection()` opt the render that
 * calls them out of prerendering. Called from a **page**, that costs one route.
 * Called from the **root layout**, it opts out *the entire application* — every
 * route at once — and no page below can opt back in.
 *
 * The blast radius is therefore wildly out of proportion to how the diff looks.
 * There is no build error. There is no failing test: a prerendered shell and a
 * per-request render deliver identical markup to an identical browser, so the
 * acceptance suite cannot see it either. The only symptom is a letter in the
 * build's route listing that nobody reads.
 *
 * That is not hypothetical. This application rendered `RuntimeConfigScript` —
 * which calls `connection()` — from `app/layout.tsx`, and all 38 routes reported
 * `ƒ` for months while the Go architecture test, four sibling lint rules and the
 * whole acceptance suite stayed green.
 *
 * ── The one-hop limit, stated rather than hidden ──────────────────────────────
 *
 * The original defect was NOT a direct call. The layout rendered a component,
 * and the component made the call. So a rule checking only this file's own
 * imports would have missed the exact bug it exists to catch.
 *
 * This rule therefore also resolves each component the root layout renders and
 * scans that module's source — **one hop, and no further**. A component that
 * imports a helper that calls `headers()` is not detected. That limit is real
 * and deliberate: a full transitive walk in a lint rule is slow and fragile, and
 * a general net already exists in the build-output mode check (FR-024h), which
 * observes the *outcome* rather than guessing at the cause. This rule is the
 * fast, specific one; that check is the thorough, general one.
 * ─────────────────────────────────────────────────────────────────────────────
 */

"use strict";

const fs = require("node:fs");
const path = require("node:path");

/** Every module specifier whose exports suspend prerendering. */
const REQUEST_TIME_MODULES = new Set(["next/headers"]);

/**
 * Request-time exports of modules that are otherwise perfectly ordinary.
 *
 * `next/server` is imported all over a normal application for `NextResponse`
 * and `NextRequest`; only `connection` is a problem, so the module cannot be
 * banned wholesale the way `next/headers` can.
 */
const REQUEST_TIME_NAMED_EXPORTS = {
  "next/server": new Set(["connection"]),
};

/** Extensions tried when resolving an import to a file on disk. */
const EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"];

/** True for the application's own root layout, and nothing else. */
function isRootLayout(filename) {
  const normalized = filename.split(path.sep).join("/");
  return /(^|\/)app\/layout\.(tsx|ts|jsx|js)$/.test(normalized);
}

/**
 * Whether importing `specifier` pulls in a request-time API.
 *
 * `imported` is the set of named bindings taken from it; a bare or namespace
 * import of `next/headers` still counts, because everything it exports
 * suspends.
 */
function isRequestTimeImport(specifier, importedNames) {
  if (REQUEST_TIME_MODULES.has(specifier)) return true;

  const flagged = REQUEST_TIME_NAMED_EXPORTS[specifier];
  if (!flagged) return false;
  // A namespace import (no named bindings recorded) of a module with only
  // *some* offending exports is not evidence on its own.
  return importedNames.some((name) => flagged.has(name));
}

/** The named bindings an import declaration takes, ignoring default/namespace. */
function namedBindings(node) {
  return node.specifiers
    .filter((specifier) => specifier.type === "ImportSpecifier")
    .map((specifier) =>
      specifier.imported.type === "Identifier"
        ? specifier.imported.name
        : specifier.imported.value,
    );
}

/**
 * Resolves an import specifier to a file, for the one-hop scan.
 *
 * `@/` is the application root (`tsconfig.json` maps `@/*` to `./*`), which is
 * the directory holding `app/`. Anything not resolvable — a package, a type-only
 * path, a file that moved — yields null and is simply not scanned; this rule
 * never fails a lint run because a path did not resolve.
 */
function resolveModule(specifier, fromFile, appRoot) {
  let base;
  if (specifier.startsWith("@/")) {
    base = path.join(appRoot, specifier.slice(2));
  } else if (specifier.startsWith(".")) {
    base = path.resolve(path.dirname(fromFile), specifier);
  } else {
    return null;
  }

  for (const extension of EXTENSIONS) {
    const candidate = base + extension;
    if (fs.existsSync(candidate)) return candidate;
  }
  for (const extension of EXTENSIONS) {
    const candidate = path.join(base, "index" + extension);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Scans one module's source for a request-time import.
 *
 * A regular expression rather than a parse, deliberately: this runs once per
 * component the root layout renders, the shapes it must recognise are import
 * statements at the top of a file, and parsing every dependency to catch a
 * one-line pattern is not a trade worth making inside a linter.
 */
function usesRequestTimeApi(file) {
  let source;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }

  if (/\bfrom\s*["']next\/headers["']/.test(source)) return "next/headers";
  if (
    /\bimport\s*\{[^}]*\bconnection\b[^}]*\}\s*from\s*["']next\/server["']/.test(
      source,
    )
  ) {
    return "connection from next/server";
  }
  return null;
}

/** The directory `@/` addresses — the parent of `app/`. */
function applicationRoot(filename) {
  const normalized = filename.split(path.sep).join("/");
  const index = normalized.lastIndexOf("/app/");
  return index === -1 ? path.dirname(filename) : normalized.slice(0, index);
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow request-time APIs in the root layout, which opt the whole application out of prerendering",
    },
    schema: [],
    messages: {
      direct:
        "'{{specifier}}' is a request-time API, and this is the ROOT LAYOUT. " +
        "Calling one here opts EVERY route in the application out of " +
        "prerendering — not just this file — and no page below can opt back " +
        "in. Move the read into the page or component that needs it, behind " +
        "its own <Suspense> boundary (frontend-architecture-refactor FR-023a).",
      rendered:
        "<{{component}}> reaches for {{api}}, and this is the ROOT LAYOUT. " +
        "Rendering it here opts EVERY route in the application out of " +
        "prerendering. This is exactly how RuntimeConfigScript made all 38 " +
        "routes render per request. Render it lower in the tree, behind its " +
        "own <Suspense> boundary (frontend-architecture-refactor FR-023a).",
    },
  },

  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (!isRootLayout(filename)) return {};

    const appRoot = applicationRoot(filename);
    /** Local binding name → module specifier, for the one-hop scan. */
    const componentSources = new Map();

    return {
      ImportDeclaration(node) {
        const specifier = node.source.value;
        if (typeof specifier !== "string") return;

        if (isRequestTimeImport(specifier, namedBindings(node))) {
          context.report({ node, messageId: "direct", data: { specifier } });
          return;
        }

        // Record every local binding so a JSX element can be traced back to the
        // module it came from.
        for (const imported of node.specifiers) {
          componentSources.set(imported.local.name, specifier);
        }
      },

      // `await import("next/headers")` evades ImportDeclaration entirely.
      ImportExpression(node) {
        if (
          node.source.type === "Literal" &&
          typeof node.source.value === "string" &&
          isRequestTimeImport(node.source.value, [])
        ) {
          context.report({
            node,
            messageId: "direct",
            data: { specifier: node.source.value },
          });
        }
      },

      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier") return;

        const component = node.name.name;
        const specifier = componentSources.get(component);
        if (!specifier) return;

        const file = resolveModule(specifier, filename, appRoot);
        if (!file) return;

        const api = usesRequestTimeApi(file);
        if (api) {
          context.report({
            node,
            messageId: "rendered",
            data: { component, api },
          });
        }
      },
    };
  },
};
