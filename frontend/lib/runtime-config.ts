/**
 * Configuration the container reads when it *starts*, not when the image was
 * built.
 *
 * Next inlines every `NEXT_PUBLIC_*` value into the JavaScript it ships, which
 * welds an image to one environment: a UAT build literally contains the UAT API
 * URL as a string constant, so the artifact UAT signed off on can never be the
 * artifact production runs. Promotion becomes a rebuild, and a rebuild is a
 * different binary than the one that was tested.
 *
 * So the server reads these values out of its own environment per request and
 * writes them into the document as a global; the browser reads them back from
 * there. One image, a different environment per deployment, no rebuild.
 *
 * Everything the browser needs to be configured with belongs here. A value left
 * on the `NEXT_PUBLIC_*` path is a value that quietly re-welds the image: it is
 * inlined as a string constant at build time, so the artifact UAT signed off on
 * can never be the artifact production runs.
 */

/** The global the server writes and the browser reads. */
export const RUNTIME_CONFIG_KEY = "__TICKETING_RUNTIME_CONFIG__";

// The emptiness is the point, and it is documented below. `object` and
// `unknown` would both accept values this must never hold, and
// `Record<string, never>` cannot be produced by the resolver. The braces are
// where the next per-environment field goes.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type RuntimeConfig = {
  /**
   * NOTE: the API's base URL is deliberately NOT here.
   *
   * Everything in this type is written into the document and read back by the
   * browser, and the browser must never learn where the ticketing API lives
   * (frontend-architecture-refactor FR-001, Constitution Principle X). It is read on the server only,
   * from `lib/server/env.ts`. Adding it back would undo US1 — the rule the
   * other six depend on — while looking like a configuration tidy-up.
   */
  /**
   * NOTHING ELSE, for now — and that is a state, not an oversight.
   *
   * The five QRIS frame values that were the rest of this type were retired
   * with the frame text they fed (spec 020); the API address that preceded them
   * moved to the server (FR-001). Between them the browser is left with no
   * per-environment configuration at all, so the injected payload is empty and
   * a deployment still exporting `QRIS_MERCHANT_NAME` and friends is simply not
   * consulted — no warning, no failure.
   *
   * The mechanism is kept rather than deleted with its last field: the injection
   * point, the `<` escaping below and the resolution order above are what a
   * promotable image needs the moment a browser-visible per-environment value
   * exists again, and the test that this payload never carries the API's address
   * is a regression pin for the rule the rest of the frontend rests on.
   */
};

declare global {
  interface Window {
    [RUNTIME_CONFIG_KEY]?: Partial<RuntimeConfig>;
  }
}

/**
 * Resolves the config from the process environment.
 *
 * There is nothing left to read (see the note on `RuntimeConfig`), so this is an
 * empty object today. It is still the seam: when a browser-visible
 * per-environment value exists again it is read here, from the bare name rather
 * than a `NEXT_PUBLIC_` one, so the image stays promotable.
 *
 * Only ever meaningful on the server. In the browser bundle the bare names are
 * not inlined by Next, which is precisely why such values have to travel
 * through the document instead.
 */
export function runtimeConfigFromEnv(): RuntimeConfig {
  return {};
}

/**
 * The effective config for the caller, whichever side of the wire it is on.
 *
 * Every field the injected config carries wins, including one that arrives
 * empty: the server has already resolved the fallbacks, so an empty value there
 * is genuinely unset and must not be quietly refilled from a build-time
 * constant. The environment covers the rest — the server itself, the unit suite,
 * the brief window before the injected script has run, and any field added to
 * the type after a payload was written.
 */
export function runtimeConfig(): RuntimeConfig {
  if (typeof window !== "undefined") {
    const injected = window[RUNTIME_CONFIG_KEY];

    // Presence of the object is the marker now. It used to be `apiBaseUrl`,
    // the one field with no meaningful empty value — but that field is gone
    // (see the note on RuntimeConfig).
    if (injected) {
      return { ...runtimeConfigFromEnv(), ...injected };
    }
  }

  return runtimeConfigFromEnv();
}

/**
 * The script body that carries the config into the document.
 *
 * `<` is escaped because the payload is interpolated into an inline `<script>`:
 * a value containing `</script>` would otherwise close the element early and
 * turn configuration into markup.
 */
export function runtimeConfigScript(config: RuntimeConfig): string {
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  return `window.${RUNTIME_CONFIG_KEY}=${json};`;
}
