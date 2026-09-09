"use client";

import { useCallback, useState } from "react";

/**
 * Copy a value to the clipboard, and remember whether it worked.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT NEVER REJECTS, AND THAT IS THE POINT.
 *
 * `navigator.clipboard` is absent in an insecure context and refusable by
 * permission, and `?.writeText(…)` on an absent clipboard returns `undefined` —
 * so a caller writing `navigator.clipboard?.writeText(v).then(…)` throws a
 * TypeError in exactly the browsers the optional chain was meant to protect
 * against. This resolves to a boolean instead, so every caller handles the
 * refusal the same way rather than each discovering that edge separately.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `copied` is the LAST outcome, and callers use it to gate a control — the
 * create wizard will not advance until the issued password has been taken
 * (spec 027 FR-045). `reset()` puts it back, which that wizard needs because
 * rerolling the password must re-lock the step: copying one value and then
 * generating another would hand over a credential the account does not have.
 *
 * The message is DELIBERATELY not here. A toast belongs to the surface, whose
 * words depend on what was copied — a password, an order number, a code — and a
 * hook that owned the wording would make one of those wrong.
 */
export function useCopyToClipboard(): {
  /** Whether the most recent attempt put the value on the clipboard. */
  copied: boolean;
  /** Resolves TRUE when the clipboard took it, FALSE when it refused. */
  copy: (value: string) => Promise<boolean>;
  reset: () => void;
} {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(async (value: string) => {
    try {
      const written = navigator.clipboard?.writeText(value);
      // Absent clipboard: `?.` yields undefined rather than a promise, so this
      // is a refusal and not an error to propagate.
      if (!written) {
        setCopied(false);
        return false;
      }
      await written;
      setCopied(true);
      return true;
    } catch {
      setCopied(false);
      return false;
    }
  }, []);

  const reset = useCallback(() => setCopied(false), []);

  return { copied, copy, reset };
}
