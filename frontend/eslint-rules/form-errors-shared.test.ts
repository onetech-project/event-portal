import path from "node:path";

import { describe, expect, it } from "bun:test";

import tsParser from "@typescript-eslint/parser";
import { type Rule, Linter } from "eslint";

import formErrorsShared from "./form-errors-shared.cjs";

// The rule is CommonJS with no type declarations, so its `meta.type` widens to
// `string`; the lint step loads it the same untyped way.
const rule = formErrorsShared as unknown as Rule.RuleModule;

/**
 * `contract/form-errors-shared`, driven through ESLint's `Linter` API.
 *
 * Not `RuleTester`: whether it runs under `bun test` is unverified, and `Linter`
 * needs no test framework at all — the rule is exercised exactly as the lint
 * step exercises it, one file at a time.
 */
const HOSTS = ["@/hooks/useAction", "@/hooks/useBlockAction"];

/*
  RELATIVE paths, resolved against the working directory: a flat config matches
  `files` against paths under its base, and a path outside it is reported as "No
  matching configuration found" rather than linted.
*/
function lint(code: string, relative = "components/x/form.tsx") {
  const filename = path.join(process.cwd(), relative);
  const linter = new Linter({ configType: "flat" });
  return linter
    .verify(
      code,
      [
        {
          files: ["**/*.ts", "**/*.tsx"],
          languageOptions: {
            parser: tsParser,
            parserOptions: { ecmaFeatures: { jsx: true } },
          },
          plugins: { contract: { rules: { "form-errors-shared": rule } } },
          rules: { "contract/form-errors-shared": ["error", { hosts: HOSTS }] },
        },
      ],
      { filename },
    )
    .map((message) => message.messageId ?? message.message);
}

describe("condition A: nothing but the shared piece reads fieldErrors", () => {
  it("refuses a component reading a result's fieldErrors", () => {
    expect(
      lint(`"use client";
        export function F({ result }) { return result.fieldErrors?.name; }`),
    ).toEqual(["readsFieldErrors"]);
  });

  it("refuses a destructured fieldErrors", () => {
    expect(
      lint(
        `export function f(outcome) { const { fieldErrors } = outcome; return fieldErrors; }`,
      ),
    ).toEqual(["readsFieldErrors"]);
  });

  it.each([
    "lib/form-errors.ts",
    "hooks/useFormErrors.ts",
    "lib/server/action-result.ts",
    "services/ticket/save-ticket-type.ts",
    "components/x/form.test.tsx",
  ])("lets %s read it", (filename) => {
    expect(lint(`export const f = (r) => r.fieldErrors;`, filename)).toEqual(
      [],
    );
  });
});

describe("condition B: a client module using an action's result goes through the piece", () => {
  it("refuses a form that reads only the message", () => {
    expect(
      lint(`"use client";
        import { register } from "@/services/ticket/register";
        export function F() {
          async function submit(values) {
            const result = await register(values);
            return result.message;
          }
          return null;
        }`),
    ).toEqual(["unsharedResult"]);
  });

  it.each([
    ["the hook", `import { useFormErrors } from "@/hooks/useFormErrors";`],
    ["the pure split", `import { splitFormErrors } from "@/lib/form-errors";`],
    ["a hosting hook", `import { useAction } from "@/hooks/useAction";`],
  ])("accepts a module importing %s", (_label, sharedImport) => {
    expect(
      lint(`"use client";
        import { register } from "@/services/ticket/register";
        ${sharedImport}
        export async function submit(values) { return await register(values); }`),
    ).toEqual([]);
  });

  it("accepts a logout bound to a form, whose result nothing reads", () => {
    expect(
      lint(`"use client";
        import { logout } from "@/services/login/logout";
        export function Shell() { return logout.bind(null); }`),
    ).toEqual([]);
  });

  it("accepts a call whose result is discarded", () => {
    expect(
      lint(`"use client";
        import { forgetVisitor } from "@/services/points/visitor/forget-visitor";
        export async function forget() { await forgetVisitor(); }`),
    ).toEqual([]);
  });

  it("ignores a type-only import", () => {
    expect(
      lint(`"use client";
        import type { SaveResult } from "@/services/ticket/register";
        export const f = (r: SaveResult) => r.status;`),
    ).toEqual([]);
  });

  // A server component is not a form; its reads are the page's.
  it("ignores a module without the client directive", () => {
    expect(
      lint(`import { register } from "@/services/ticket/register";
        export async function Page() { const r = await register({}); return r.message; }`),
    ).toEqual([]);
  });
});
