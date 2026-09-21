/**
 * jest-dom's matchers, and `toStartWith`/`toEndWith`, declared onto this
 * runner's `expect`.
 *
 * jest-dom ships its own `vitest.d.ts` augmentation, reached only through the
 * runtime side-effect import `import "@testing-library/jest-dom/vitest"` in
 * `vitest.setup.ts` — a project-wide `tsc` run does not reliably load an
 * ambient augmentation that is reachable ONLY through one file's side-effect
 * import, so it is declared explicitly here too, the same way the runner
 * this replaced typed it (`bun-test-matchers.d.ts`, now deleted).
 *
 * `toStartWith`/`toEndWith` are registered at runtime in `vitest.setup.ts`;
 * the runner this replaced (`bun test`) shipped them as built-ins, Vitest
 * does not.
 *
 * Without this the suite still PASSES and the build still FAILS: every
 * `toBeInTheDocument`, `toStartWith` and the rest is a type error against
 * `Assertion<T>`, and `next build` is this project's typecheck of record.
 */
import type { TestingLibraryMatchers } from "@testing-library/jest-dom/matchers";

declare module "vitest" {
  /* eslint-disable @typescript-eslint/no-explicit-any -- matches jest-dom's
     own `vitest.d.ts` augmentation exactly, so the two cannot disagree. */
  interface Assertion<T = any> extends TestingLibraryMatchers<any, T> {
    toStartWith(expected: string): void;
    toEndWith(expected: string): void;
  }
  /* eslint-disable-next-line @typescript-eslint/no-empty-object-type -- an
     empty `extends` IS the interface-merging idiom; there is nothing to add,
     only to merge. */
  interface AsymmetricMatchersContaining extends TestingLibraryMatchers<
    any,
    any
  > {}
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

// A top-level export is what makes this file a MODULE rather than a global
// script — without one, `declare module "vitest"` above REPLACES the real
// module's shape instead of augmenting it, and every named import from
// "vitest" across the project stops resolving.
export {};
