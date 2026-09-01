import { afterEach, describe, expect, it } from "bun:test";

import {
  RUNTIME_CONFIG_KEY,
  runtimeConfig,
  runtimeConfigFromEnv,
  runtimeConfigScript,
} from "./runtime-config";

/**
 * The runtime-over-build-time mechanism, with nothing left to carry.
 *
 * `RuntimeConfig` has no fields today: the five QRIS frame values that used to
 * exercise the resolution order were retired with the frame text they fed
 * (spec 020), and the API's base URL — which main exercised it on afterwards —
 * moved to the server, where the browser cannot reach it (frontend-architecture-refactor FR-001,
 * Constitution Principle X).
 *
 * So the resolution-order cases are gone, because there is no longer a value to
 * resolve. What is asserted here is what is still true and still load-bearing:
 * the injected object wins over the environment, the payload cannot break out of
 * its `<script>`, and — the guard that matters most — the payload never carries
 * the API's address.
 */

afterEach(() => {
  delete window[RUNTIME_CONFIG_KEY];
  delete process.env.API_BASE_URL;
});

describe("runtimeConfigFromEnv", () => {
  it("resolves to an empty config, because nothing browser-visible is configured", () => {
    process.env.API_BASE_URL = "http://api.internal:8080/api/v1";

    // Specifically NOT picked up: the address is a server-side value, and this
    // function is the one whose result reaches the browser.
    expect(runtimeConfigFromEnv()).toEqual({});
  });
});

describe("runtimeConfig", () => {
  it("uses the injected config, which is what makes one image promotable", () => {
    // Presence of the object is the marker that the server injected at all —
    // there is no field left that could serve as one.
    window[RUNTIME_CONFIG_KEY] = {};

    expect(runtimeConfig()).toEqual({});
  });

  it("falls back to the environment when nothing was injected", () => {
    expect(runtimeConfig()).toEqual({});
  });

  // Not covered, and deliberately noted rather than quietly missing: an
  // injected field that arrives EMPTY must still win over the environment, so
  // that a deployment which unsets something does not silently inherit the
  // build's value. With no fields at all the case has no observable form. The
  // spread in runtimeConfig() that implements it is kept for the next field
  // added, and this comment is here so whoever adds one restores the test with
  // it.
});

describe("runtimeConfigScript", () => {
  it("assigns the whole config to the agreed global", () => {
    const script = runtimeConfigScript({});

    expect(script).toBe(`window.${RUNTIME_CONFIG_KEY}={};`);
  });

  // The payload is interpolated into an inline <script>, so a value containing
  // a closing tag would end the element early and run whatever followed. There
  // is no field to carry one today, so the escaping is exercised directly — it
  // is the mechanism being kept, not a field's behaviour.
  it("escapes '<' so a value can never close the script element early", () => {
    const script = runtimeConfigScript({
      hostile: "</script><script>alert(1)</script>",
    } as unknown as Parameters<typeof runtimeConfigScript>[0]);

    expect(script).not.toContain("</script>");
    expect(script).toContain("\\u003c/script>");
  });

  /**
   * The guard that matters most here, and it belongs in this file rather than
   * anywhere else: whatever else the payload carries, it must never carry the
   * API's address (FR-001). A field added to `RuntimeConfig` later would be
   * injected automatically, so this fails the moment one is.
   */
  it("never carries the ticketing API's address", () => {
    process.env.API_BASE_URL = "http://api.internal:8080/api/v1";

    const script = runtimeConfigScript(runtimeConfigFromEnv());

    expect(script).not.toContain("apiBaseUrl");
    expect(script).not.toContain("api.internal");
  });
});
