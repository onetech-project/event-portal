/**
 * What kind of thing a source file is (frontend-architecture-refactor FR-028f, FR-034c).
 *
 * The directory contract is enforced rather than stated — prose does not fail a
 * commit — and these are the predicates the sweep beside this file applies to
 * the tree. They live in their own module rather than inside the test so a lint
 * rule can adopt the same definitions later without restating them, which is
 * how two enforcement points come to disagree.
 */

/** A generated data module: output rather than authored code. */
export function isDataModule(file: string): boolean {
  return file.endsWith("-data.ts");
}

/** Test scaffolding — fixtures and render helpers shared by several tests. */
export function isTestScaffolding(file: string): boolean {
  return /-fixtures\.tsx?$/.test(file);
}

/** A test, as against the thing it tests. */
export function isTest(file: string): boolean {
  return /\.test\.tsx?$/.test(file);
}

/**
 * Whether a module actually declares a component.
 *
 * By shape, because there is no other honest signal: JSX, or one of the two
 * React wrappers a component can hide behind. A module under `components/`
 * that matches none of them renders nothing, which makes it a helper filed in
 * the wrong place.
 */
export function declaresComponent(source: string): boolean {
  return /(<[A-Za-z]|React\.forwardRef|React\.memo|createContext)/.test(source);
}
