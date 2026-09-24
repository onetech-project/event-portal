"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";

import { useToastSlot } from "@/hooks/useToastSlot";
import { toastRefusal } from "@/lib/client/toast-refusal";
import { type Refusal, splitFormErrors } from "@/lib/form-errors";

/**
 * What the content-block cards each do with a write (frontend-architecture-refactor FR-020).
 *
 * A block write is a server action that revalidates on the server; `refresh()`
 * is what makes the page already open pick the new markup up. Extracted from
 * `content-block-form.tsx` when the cards became four files (FR-033a) — four
 * copies of this is where four different failure messages come from.
 *
 * Its feedback is a TOAST, both ways (FR-016b, amended 2026-09-24). A card used
 * to render its refusal above its own list, which pushed the list down under
 * the pointer of the admin who had just pressed a row's button.
 */
/** Runs an action, toasts its outcome, and refreshes on success. */
export function useBlockAction(): {
  run: (
    action: () => Promise<Refusal>,
    options?: {
      /** Toasted when the write lands. Omit where the refreshed list is the report. */
      success?: string;
    },
  ) => void;
  pending: boolean;
} {
  const router = useRouter();
  // One toast per card; a fresh id per answer (see `useToastSlot` for why).
  const slot = useToastSlot();
  const [pending, startTransition] = useTransition();

  return {
    pending,
    run(action, options = {}) {
      slot.dismiss();
      startTransition(async () => {
        const result = await action();
        if (result.status === "success") {
          // The action already revalidated on the server; this is what makes the
          // open page pick the new markup up.
          router.refresh();
          if (options.success) {
            toast.success(options.success, { id: slot.next() });
          }
          return;
        }
        // A card renders no field slots, so everything the refusal says goes in
        // its toast (FR-016b); the fallback is for a refusal that said nothing.
        const sentences = splitFormErrors(result, []).unplaced;
        toastRefusal(
          sentences.length > 0
            ? sentences
            : ["That did not work. Please try again."],
          { id: slot.next() },
        );
      });
    },
  };
}
