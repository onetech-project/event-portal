import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "bun:test";

import {
  declaresComponent,
  isDataModule,
  isTest,
  isTestScaffolding,
} from "./structure";

/**
 * `components/` holds components (frontend-architecture-refactor FR-028f).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Enforced rather than stated, for the same reason every other rule in this
 * contract is: prose does not fail a commit.
 *
 * The rule exists because `components/ui/**` is the one path where the size and
 * one-component rules are switched off — an exemption written for vendor-shaped
 * primitives the project does not author. That makes it the path anything
 * awkward drifts into, and it had collected 8,787 lines of generated icon data,
 * a lookup map and a 550-line application component before anyone noticed.
 *
 * A data module under `components/` is also a category error with a cost: it
 * reads as application code to anything scanning the tree, which is how a
 * test-only or generated module ends up imported by a page.
 * ─────────────────────────────────────────────────────────────────────────────
 */

const COMPONENTS = path.join(import.meta.dirname, "..", "components");

/** Every file under `components/`, recursively, as repo-relative paths. */
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const files = walk(COMPONENTS).map((file) =>
  path.relative(path.join(import.meta.dirname, ".."), file),
);

describe("components/ holds components", () => {
  it("has no generated data modules", () => {
    // `*-data.ts` is exempt from the size ceiling by filename, which is exactly
    // why one under `components/` is invisible: nothing complains about it.
    const data = files.filter(isDataModule);

    expect(data, "data belongs in lib/, not components/ (FR-028f)").toEqual([]);
  });

  it("has no test scaffolding", () => {
    // Tests stay beside their subject (FR-034); the fixtures they share do not
    // (FR-034c). A `*-fixtures.tsx` in a component directory reads as shippable
    // code, and imports of it are not obviously wrong until they ship.
    const fixtures = files.filter(isTestScaffolding);

    expect(
      fixtures,
      "test scaffolding belongs in lib/test/<domain>/ (FR-034c)",
    ).toEqual([]);
  });

  it("declares a component in every non-test module", () => {
    const modules = files.filter(
      (file) =>
        /\.tsx?$/.test(file) && !isTest(file) && !file.endsWith(".d.ts"),
    );

    const withoutComponents = modules.filter(
      (file) =>
        !declaresComponent(
          fs.readFileSync(path.join(import.meta.dirname, "..", file), "utf8"),
        ),
    );

    expect(
      withoutComponents,
      "a module under components/ that renders nothing is a helper — file it in lib/ (FR-028f)",
    ).toEqual([]);
  });
});
