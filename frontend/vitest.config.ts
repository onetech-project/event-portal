import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// Configuration for a tool lives where the tool is invoked from (FR-028g) —
// the same rule that put both Playwright configs at this level. This
// translates the previous runner's [test] section 1:1 to Vitest's equivalents.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
  test: {
    globals: false,
    environment: "happy-dom",
    setupFiles: ["./vitest.setup.ts"],
    // The acceptance suite is NOT unit tests (research R39) — every file
    // under __test__/specs/ is `*.spec.ts` and must stay out of this run.
    exclude: ["**/node_modules/**", "__test__/**"],
    testTimeout: 15_000,
    server: {
      deps: {
        // ZOD IS INLINED BECAUSE IT DOES NOT SURVIVE BEING EXTERNALISED HERE.
        //
        // Its entry point is `import * as z from "./v4/classic/external.js"`,
        // then `export * from` that same module, then `export { z }`. Left
        // external — the SSR default — the star re-export arrives intact while
        // the named `z` binding does not, so `import { z } from "zod"` lands
        // as `undefined` and every schema module dies on `z.object`. It
        // presents as a fault in `schema/`, which is nowhere near the cause.
        //
        // Inlining routes zod through Vite's own transform instead of the
        // runtime's loader, where the binding resolves. Measured against Bun;
        // the suite does not run on Node at all (see the guard in
        // `vitest.setup.ts`), so this is not a Node-vs-Bun toggle.
        inline: ["zod"],
      },
    },
    coverage: {
      // V8 coverage collection instruments through node:inspector's V8-only
      // profiler API, which does not exist on Bun's JavaScriptCore runtime —
      // Vitest's own docs list Bun among the runtimes the v8 provider does
      // not work on. Istanbul pre-instruments the source instead, so it does
      // not depend on the underlying engine.
      provider: "istanbul",
      reportsDirectory: "coverage",
      reporter: [],
      // Coverage tracks only files a test LOADED, so a module with no test is
      // absent rather than zero (research R46) — matching the runner this
      // replaced. `all: true` would also scan build output such as `.next/`
      // for "untested" files.
      all: false,
      exclude: [
        "**/loading.tsx",
        "**/layout.tsx",
        "**/error.tsx",
        "**/not-found.tsx",
        "**/global-error.tsx",
        "types/**",
        "**/*.d.ts",
        "scripts/**",
        "*.config.*",
        "eslint-rules/**",
        "__test__/**",
        "lib/test/**",
        "vitest.setup.ts",
        "components/ui/**",
      ],
    },
  },
});
