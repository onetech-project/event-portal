"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { useFormErrors } from "@/hooks/useFormErrors";
import { savePrefix } from "@/services/event/save-prefix";
import { useStaffEventSurface } from "@/hooks/useStaffEventSurface";

/**
 * The Prefix tab (spec 027 FR-230, spec 028 FR-037).
 *
 * This closes the gap FR-219 recorded on 2026-09-09 — "the visitor handle
 * prefix has NO console editor, and the seeded value stands" — which was
 * accepted at the time rather than papered over.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SCREEN MUST SAY WHAT A RENAME ACTUALLY DOES — AND THAT REVERSED.
 *
 * It used to say old handles keep their prefix, because they did: a handle was
 * stamped at slot creation and never revisited. That produced a leaderboard
 * showing two shapes at once, which reads as a fault rather than as a rename,
 * so spec 029 FR-037 re-issues every DEFAULT handle with the change.
 *
 * What the sentence has to carry now is the other half: a name the visitor
 * CHOSE is theirs and does not move (FR-039). An organiser who did not know
 * that would expect one uniform list and go looking for the names that "failed"
 * to follow.
 * ─────────────────────────────────────────────────────────────────────────────
 */

/*
  The one name this card has an error slot for (FR-016b). The API's message, and
  a refusal under any other name, go to the card's alert instead of being
  dropped — reading one key and falling back to the message lost the rest.
*/
const RENDERED = ["username_prefix"] as const;

export function PrefixForm({ prefix }: { prefix: string }) {
  // The surface this writes, from the address it is rendered at (spec 030
  // FR-029). It was threaded down as a prop until then; the URL already said
  // it, and a restatement can disagree.
  const surface = useStaffEventSurface();
  const router = useRouter();
  const [value, setValue] = useState(prefix);
  const refusal = useFormErrors({ rendered: RENDERED });
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit() {
    refusal.clear();
    setSaved(false);
    startTransition(async () => {
      const result = await savePrefix(surface, value);
      if (result.status === "success") {
        setSaved(true);
        router.refresh();
        return;
      }
      // The fallback is for a refusal that said nothing at all; beside a placed
      // error the split leaves it out.
      refusal.apply({
        ...result,
        message: result.message ?? "The prefix could not be saved.",
      });
    });
  }

  const example = `${value.trim() || "user"}_04817263`;

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <Field
          label="Visitor handle prefix"
          error={refusal.placed.username_prefix}
        >
          <Input
            id="username-prefix"
            value={value}
            maxLength={20}
            onChange={(e) => {
              setValue(e.target.value);
              setSaved(false);
            }}
          />
        </Field>

        <p className="text-sm text-muted-foreground">
          Every visitor at this event gets a display name beginning with this.
          For example: <span className="font-mono">{example}</span>
        </p>

        <p className="text-sm text-muted-foreground">
          <strong className="font-medium text-foreground">
            Changing the prefix renames every visitor still on a default name.
          </strong>{" "}
          Names visitors chose themselves are not changed.
        </p>

        <FormErrorAlert errors={refusal.unplaced} />
        {saved ? <StatusAlert tone="success">Prefix saved.</StatusAlert> : null}

        <Button onClick={submit} disabled={pending || value.trim() === prefix}>
          {pending ? "Saving…" : "Save prefix"}
        </Button>
      </CardContent>
    </Card>
  );
}
