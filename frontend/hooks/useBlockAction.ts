"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { type Refusal, splitFormErrors } from "@/lib/form-errors";

/**
 * What the four content-block cards each do with a write (frontend-architecture-refactor FR-020).
 *
 * A block write is a server action that revalidates on the server; `refresh()`
 * is what makes the page already open pick the new markup up. Extracted from
 * `content-block-form.tsx` when the cards became four files (FR-033a) — four
 * copies of this is where four different failure messages come from.
 */
/** Runs an action, reports its failure, and refreshes on success. */
export function useBlockAction(): {
  run: (action: () => Promise<Refusal>) => void;
  pending: boolean;
  message: string | null;
} {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return {
    pending,
    message,
    run(action) {
      setMessage(null);
      startTransition(async () => {
        const result = await action();
        if (result.status === "success") {
          // The action already revalidated on the server; this is what makes the
          // open page pick the new markup up.
          router.refresh();
          return;
        }
        // A card renders no field slots, so everything the refusal says goes in
        // its one line (FR-016b); the fallback is for a refusal that said nothing.
        setMessage(
          splitFormErrors(result, []).unplaced.join(" ") ||
            "That did not work. Please try again.",
        );
      });
    },
  };
}
