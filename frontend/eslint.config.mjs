import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

import hookPlacement from "./eslint-rules/hook-placement.js";
import noRequestTimeApiInRootLayout from "./eslint-rules/no-request-time-api-in-root-layout.js";
import noServerImportsInClient from "./eslint-rules/no-server-imports-in-client.js";
import oneComponentPerFile from "./eslint-rules/one-component-per-file.js";
import testColocation from "./eslint-rules/test-colocation.js";
import testRequired from "./eslint-rules/test-required.js";

/**
 * The directory contract, enforced (frontend-architecture-refactor FR-029 to FR-034b).
 *
 * Six rules, listed in `specs/023-frontend-architecture-refactor/contracts/
 * directory-contract.md` §3. Three come from plugins that arrive with the
 * framework's own config; three are local, because no installed rule expresses
 * what they check — each local file says why at the top.
 *
 * These run in the commit hook, so a violation refuses the commit rather than
 * waiting for someone to notice it in review.
 */
const contract = {
  plugins: {
    contract: {
      rules: {
        "hook-placement": hookPlacement,
        "no-request-time-api-in-root-layout": noRequestTimeApiInRootLayout,
        "no-server-imports-in-client": noServerImportsInClient,
        "one-component-per-file": oneComponentPerFile,
        "test-colocation": testColocation,
        "test-required": testRequired,
      },
    },
  },
  rules: {
    // 1. lib/server/** is unreachable from any client component (FR-029).
    "contract/no-server-imports-in-client": "error",

    // 5. One exported component per file (FR-033a).
    "contract/one-component-per-file": "error",

    // 6. A unit test sits beside its subject (FR-034).
    "contract/test-colocation": "error",

    // 6b. And every subject has one (FR-058). The inverse of the rule above,
    // and the only thing that can see an untested module at all: coverage
    // reports loaded files, so a module with no test drops out of the report
    // rather than counting as zero, and the figure RISES as they multiply.
    // Carries a committed baseline of what was already untested when it landed;
    // that list may shrink and must not grow.
    "contract/test-required": "error",

    // 7. Every hook lives under hooks/, named for its export
    // (FR-033e-vi, FR-033e-vii).
    "contract/hook-placement": "error",

    // 8. The root layout reaches for no request-time API (FR-023a, FR-023b).
    // Unlike the seven above, this one is not about where code lives — it is
    // about a single file whose one mistake costs every route in the product.
    "contract/no-request-time-api-in-root-layout": "error",

    // 4. No file exceeds 500 lines (FR-033b). Blank lines and comments count:
    // the ceiling is about how much a reader has to hold at once, and a
    // 900-line file is no easier for being half prose.
    "max-lines": [
      "error",
      { max: 500, skipBlankLines: false, skipComments: false },
    ],

    // 2 and 3, both path-based, so both are `import/no-restricted-paths` zones.
    "import/no-restricted-paths": [
      "error",
      {
        zones: [
          // 2. The two audiences may not import each other (FR-030). They
          // differ in what they may assume — an admin component may render a
          // buyer's contact details, a public one may not — and an import
          // across the line is how that assumption escapes.
          {
            target: "./components/admin",
            from: "./components/visitor",
            message:
              "An admin component may not import a visitor one. Anything genuinely shared belongs in components/ui, components/icons or components/layout (frontend-architecture-refactor FR-030).",
          },
          {
            target: "./components/visitor",
            from: "./components/admin",
            message:
              "A visitor component may not import an admin one. Anything genuinely shared belongs in components/ui, components/icons or components/layout (frontend-architecture-refactor FR-030).",
          },

          // 3. The API's address is referenced only inside lib/server/**
          // (FR-029). `lib/server/env.ts` is where it is read; nothing outside
          // that directory has any business knowing where the API lives, and
          // the whole of US1 rests on the browser not being told.
          //
          // This zone was blocked until `lib/env.ts` was split (T002): the rule
          // is file-granular, so while the API helpers and the five QRIS
          // merchant-identity getters shared one module it fired on every
          // component importing only the merchant name.
          {
            target: "./app",
            from: "./lib/server/env.ts",
            message:
              "The API's address is read only inside lib/server/. Call the wrapper in lib/server/api.ts instead (frontend-architecture-refactor FR-001, FR-029).",
          },
          {
            target: "./components",
            from: "./lib/server/env.ts",
            message:
              "The API's address is read only inside lib/server/. A component never addresses the API — the page that renders it does (frontend-architecture-refactor FR-001, FR-029).",
          },
          {
            target: "./hooks",
            from: "./lib/server/env.ts",
            message:
              "The API's address is read only inside lib/server/. A hook reads this application's own endpoints (frontend-architecture-refactor FR-001, FR-005).",
          },
          {
            target: "./lib/client",
            from: "./lib/server",
            message:
              "lib/client/ runs in the browser and may not reach lib/server/ (frontend-architecture-refactor FR-029).",
          },
        ],
      },
    ],
  },
};

/**
 * The exemptions, declared here rather than left to judgement (FR-033c).
 *
 * Both are categories, not individual pardons: a file is exempt because of what
 * kind of file it is, which is checkable, rather than because someone decided
 * it was fine.
 */
const exemptions = [
  {
    // Vendor-shaped UI primitives. `dialog.tsx` exports 10 parts, `select.tsx`
    // 9, `table.tsx` 8, `card.tsx` 7 — that shape comes from the component
    // generator upstream, and splitting them breaks regeneration for no gain.
    //
    // `max-lines` is off here for the same reason: a ceiling written for
    // authored code does not apply to code this project does not author — the
    // same category judgement the `*-data.ts` exemption makes (FR-033c).
    //
    // It was previously carrying `icon-picker.tsx` too, at 550 lines and two
    // exported components. That was the exemption being borrowed rather than
    // earned: the picker is an application component, not a generated
    // primitive. It has moved to `components/icons/`, where both rules apply to
    // it, and splitting it is what that move cost (frontend-architecture-refactor FR-028f).
    files: ["components/ui/**"],
    rules: {
      "contract/one-component-per-file": "off",
      "max-lines": "off",
    },
  },
  {
    // Generated data, which is output rather than authored. The icon catalogue
    // is 8,785 lines and nobody reads it.
    files: ["**/*-data.ts"],
    rules: { "max-lines": "off" },
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  contract,
  ...exemptions,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // The acceptance suite is linted under its own configuration, not the
    // application's (frontend-architecture-refactor T016). It is a Node/Playwright program, so the
    // Next-specific rules here do not apply to it. Its two Playwright configs
    // are named separately because they sit at the frontend root rather than
    // inside the suite's directory (frontend-architecture-refactor FR-038b-iii).
    "__test__/**",
    "playwright.config.ts",
    "playwright.uat.config.ts",
    // The rules themselves are CommonJS ESLint plugins, not application code.
    "eslint-rules/**",
  ]),
]);

export default eslintConfig;
