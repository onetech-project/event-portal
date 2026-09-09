"use client";

import { useEffect, useMemo } from "react";

/**
 * A `blob:` URL for a local file, revoked when it stops being needed.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE REVOKE IS THE WHOLE REASON THIS IS A HOOK.
 *
 * `URL.createObjectURL` pins the file in memory until something revokes the
 * handle. Called inline during render it would mint a new URL on EVERY render
 * and leak every one of them — a 5 MB photo per keystroke on a form the
 * operator is still typing into. The effect's cleanup is what makes that
 * impossible rather than merely unlikely.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The URL is computed during render so the preview appears in the SAME paint
 * as the file name, rather than one render later.
 */
export function useObjectUrl(file: File | null): string | null {
  // Derived during render, NOT set from an effect. The effect version worked
  // but tripped `react-hooks`' cascading-render rule for a real reason: it
  // painted once with no preview and again with one, so every attached file
  // cost an extra render of the whole till.
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);

  // The revoke still belongs to an effect — it is the only hook that runs when
  // the value stops being used.
  useEffect(() => {
    if (!url) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  return url;
}
