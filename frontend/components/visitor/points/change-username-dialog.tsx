"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useFormErrors } from "@/hooks/useFormErrors";
import { queryKeys } from "@/lib/query-key";
import { changeUsername } from "@/services/points/visitor/change-username";

/** The one name this dialog has an error slot for (FR-016b): the box. */
const RENDERED = ["username"] as const;

/**
 * Change Username (spec 029 FR-034, design nodes 518-2713, 1429-7770, 1127-546).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE BOX STARTS EMPTY, NOT PRE-FILLED WITH THE CURRENT NAME.
 *
 * A visitor opening this holds either an automatic name they did not choose or
 * one they are replacing — in both cases they are typing something new, and a
 * pre-filled box makes them clear it first. The current name is the
 * PLACEHOLDER, which says what it is without being in the way.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * A refusal — empty, malformed, reserved or taken — appears under the box with
 * what was typed intact, because every one of them is fixed by editing it.
 * Anything else a refusal says goes to the dialog's own alert (FR-016b).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * A VISITOR THIS DEVICE NO LONGER IDENTIFIES IS HANDED TO THE PAGE.
 *
 * The cookie can lapse, be cleared or be refused between identifying and
 * pressing Save, and the action then answers `identify: true` with no sentence
 * at all. Until 2026-09-17 this read a message out of it anyway — "Something
 * went wrong" under the name, with Save pressable forever (FR-019b). No edit to
 * the box fixes it, so `onIdentify` tells the page, which closes this and asks
 * who the visitor is.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function ChangeUsernameDialog({
  eventId,
  currentName,
  open,
  onClose,
  onIdentify,
}: Readonly<{
  eventId: string;
  /** What the board shows today: an automatic name, or one already chosen. */
  currentName: string;
  open: boolean;
  onClose: () => void;
  /** This device no longer identifies a visitor: the rename cannot proceed until it does. */
  onIdentify: () => void;
}>) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const refusal = useFormErrors({ rendered: RENDERED });
  const error = refusal.placed.username ?? null;
  const [pending, startTransition] = useTransition();

  function save() {
    refusal.clear();
    startTransition(async () => {
      const result = await changeUsername(eventId, name);
      if (result.status === "success") {
        // The name reaches the board through the stream, and the visitor's own
        // chip through their standing — which is read again here rather than
        // patched, so the screen shows what the SERVER stored.
        await queryClient.invalidateQueries({
          queryKey: queryKeys.visitorStanding(eventId),
        });
        router.refresh();
        onClose();
        return;
      }
      if (result.identify) {
        onIdentify();
        return;
      }
      refusal.apply(result);
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent
        showCloseButton={false}
        className="gap-6 rounded-[24px] border bg-card p-6"
      >
        <DialogTitle className="text-[18px] font-bold text-foreground">
          Change Username
        </DialogTitle>

        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
          className="flex flex-col gap-6"
        >
          <FormErrorAlert errors={refusal.unplaced} />

          <Field label="Username" error={error ?? undefined}>
            <Input
              name="username"
              autoComplete="off"
              placeholder={currentName}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                refusal.clear();
              }}
              aria-invalid={error !== null}
            />
          </Field>

          <DialogFooter className="grid grid-cols-2 gap-3">
            <Button
              type="button"
              variant="outline"
              className="h-11.75 rounded-[12px]"
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              // Nothing typed is nothing to save (FR-034).
              disabled={name.trim() === "" || pending}
              className="h-11.75 rounded-[12px] font-semibold"
            >
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
