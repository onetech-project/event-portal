import { describe, expect, it } from "bun:test";

import { proposePassword } from "./propose-password";

describe("proposePassword", () => {
  /**
   * FR-036a: twelve characters from an alphanumeric alphabet. The design mock
   * draws twenty with symbols; FR-036a governs, because an operator reads this
   * off a card and types it at a till.
   */
  it("issues twelve alphanumeric characters", () => {
    for (let i = 0; i < 50; i++) {
      const password = proposePassword();
      expect(password).toHaveLength(12);
      expect(password).toMatch(/^[A-Za-z0-9]{12}$/);
    }
  });

  /** A credential that repeated would be no credential at all. */
  it("does not repeat itself", () => {
    const seen = new Set(Array.from({ length: 200 }, () => proposePassword()));
    expect(seen.size).toBe(200);
  });

  /**
   * The alphabet omits the characters that are read wrong off a card: O/0 and
   * I/l/1. A password nobody can type is a support call, not a secret.
   */
  it("omits the glyphs that are misread aloud", () => {
    const joined = Array.from({ length: 200 }, () => proposePassword()).join(
      "",
    );
    for (const glyph of ["O", "0", "I", "l", "1"]) {
      expect(joined).not.toContain(glyph);
    }
  });
});
