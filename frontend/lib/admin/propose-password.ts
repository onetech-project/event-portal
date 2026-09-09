/**
 * Generates a staff password the edit dialog can PROPOSE (spec 027 FR-196).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * TWELVE CHARACTERS, ALPHANUMERIC (FR-036a).
 *
 * The design mock draws a 20-character value containing `_`, `!`, `@` and `}`.
 * FR-036a governs and was flagged rather than silently adopted: an operator
 * reads this off a card and types it at a till, and the alphabet is what makes
 * that possible. Widening it is an amendment to FR-036a, which also governs the
 * sign-in input.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `crypto.getRandomValues`, never `Math.random`: this is a credential, and the
 * modulo bias of a naive mapping is avoided by REJECTING bytes that fall outside
 * the largest whole multiple of the alphabet rather than folding them in.
 */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const LENGTH = 12;

export function proposePassword(): string {
  // The largest multiple of the alphabet that fits in a byte. Anything above it
  // is redrawn, so every character is equally likely.
  const limit = Math.floor(256 / ALPHABET.length) * ALPHABET.length;

  let out = "";
  const buffer = new Uint8Array(LENGTH * 2);
  while (out.length < LENGTH) {
    crypto.getRandomValues(buffer);
    for (const byte of buffer) {
      if (out.length === LENGTH) break;
      if (byte < limit) out += ALPHABET[byte % ALPHABET.length];
    }
  }
  return out;
}
