/**
 * jest-dom's matchers, declared onto this runner's `expect`
 * (frontend-architecture-refactor FR-063).
 *
 * The previous runner shipped a dedicated entry point that both registered the
 * matchers at runtime AND augmented its `Matchers` interface. This runner has
 * neither half: `bun-test.setup.ts` does the registration, and this file does
 * the typing.
 *
 * Without it the suite still PASSES and the build still FAILS — every
 * `toBeInTheDocument`, `toBeEnabled` and `toHaveTextContent` is a type error
 * against `Matchers<T>`, and `next build` is this project's typecheck of record.
 */
import type { TestingLibraryMatchers } from "@testing-library/jest-dom/matchers";

declare module "bun:test" {
  /* eslint-disable @typescript-eslint/no-empty-object-type -- an empty `extends`
     IS the interface-merging idiom; there is nothing to add, only to merge. */
  interface Matchers<T = unknown> extends TestingLibraryMatchers<
    typeof expect.stringContaining,
    T
  > {}
  interface AsymmetricMatchers extends TestingLibraryMatchers<
    unknown,
    unknown
  > {}
  /* eslint-enable @typescript-eslint/no-empty-object-type */
}
