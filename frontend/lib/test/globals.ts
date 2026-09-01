/**
 * Stubbing globals and environment variables, restored between tests
 * (frontend-architecture-refactor FR-064).
 *
 * Under `lib/test/` because a stub helper is scaffolding, and `lib/` is where
 * this contract puts helpers (FR-034c). The tests themselves stay beside their
 * subjects (FR-034); this is what several of them share.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * Why this file exists at all.
 *
 * The runner this project left had `vi.stubGlobal`, `vi.stubEnv` and the two
 * `unstubAll*` calls that undid them. `bun:test` has no equivalent of any of the
 * four, and 98 call sites needed one — hand-rolling a save/restore pair at each
 * of them would be 98 chances to forget the restore, and a forgotten restore
 * does not fail the test that forgot it. It fails an unrelated test later, in a
 * different file, depending on the order they ran in.
 *
 * `restoreAll()` is called once from the preload's `afterEach`, so no test has
 * to remember it.
 * ─────────────────────────────────────────────────────────────────────────────
 */

type GlobalStub = { key: string; existed: boolean; previous: unknown };
type EnvStub = { key: string; previous: string | undefined };

const globalStubs: GlobalStub[] = [];
const envStubs: EnvStub[] = [];

/**
 * Replace a global for the duration of one test.
 *
 * `defineProperty` rather than assignment: happy-dom installs several of these
 * as accessors, and a plain assignment to an accessor without a setter is
 * silently ignored in a module context — the test would then pass or fail
 * against the real global while reading as though it had been stubbed.
 */
export function stubGlobal(key: string, value: unknown): void {
  globalStubs.push({
    key,
    existed: key in globalThis,
    previous: (globalThis as Record<string, unknown>)[key],
  });
  Object.defineProperty(globalThis, key, {
    value,
    writable: true,
    configurable: true,
  });
}

/** Replace an environment variable for the duration of one test. */
export function stubEnv(key: string, value: string | undefined): void {
  envStubs.push({ key, previous: process.env[key] });
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

/**
 * Undo every stub, most recent first.
 *
 * Reverse order matters: stubbing the same key twice in one test must unwind to
 * the value it held before the FIRST stub, not the one between them.
 */
export function restoreAll(): void {
  for (let i = globalStubs.length - 1; i >= 0; i--) {
    const stub = globalStubs[i];
    if (stub.existed) {
      Object.defineProperty(globalThis, stub.key, {
        value: stub.previous,
        writable: true,
        configurable: true,
      });
    } else {
      delete (globalThis as Record<string, unknown>)[stub.key];
    }
  }
  globalStubs.length = 0;

  for (let i = envStubs.length - 1; i >= 0; i--) {
    const stub = envStubs[i];
    if (stub.previous === undefined) delete process.env[stub.key];
    else process.env[stub.key] = stub.previous;
  }
  envStubs.length = 0;
}

/**
 * A fresh copy of a module, replacing `vi.resetModules()` (research R41).
 *
 * This runner has no module-registry reset. It does cache by resolved specifier,
 * and a query suffix produces a different specifier — so this returns a module
 * evaluated from scratch, with its module-scope state reinitialised. Verified by
 * probe: two plain imports share a counter, two suffixed imports do not.
 *
 * Only needed where a module holds state in module scope, which is why five
 * call sites use it and the other ninety-one do not.
 */
let freshCounter = 0;
export function importFresh<T = unknown>(specifier: string): Promise<T> {
  freshCounter += 1;
  return import(`${specifier}?fresh=${freshCounter}`) as Promise<T>;
}
