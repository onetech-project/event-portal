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
import { type BrandSurface, saveBrandColor } from "@/services/admin/brand";

/**
 * The event's brand colour (FR-057, FR-058).
 *
 * ## Clearing it is an operation, not an omission
 *
 * An empty value means the design system's own palette — the same thing an
 * unbranded workspace renders in, and the same code path. So the form sends
 * `null` rather than refusing to submit, and the button says so.
 *
 * ## The colour will not change under the admin immediately
 *
 * The workspace wears the colour from a cookie written at sign-in, so an admin
 * who changes it here sees the new colour on their NEXT sign-in. That is the
 * stated staleness bound of the brand cookie rather than a defect, and the
 * screen says it out loud — an admin who saves a colour and sees nothing change
 * will otherwise save it again.
 */

/*
  The one name this form has an error slot for (FR-016b). The API's message, and
  a refusal under any other name, go to the form's alert instead of being
  dropped — reading one key and falling back to the message lost the rest.
*/
const RENDERED = ["brandPrimaryColor"] as const;

export function BrandForm({
  color,
  surface = { workspace: "admin" },
}: Readonly<{
  color: string | null;
  /**
   * Which event this writes (spec 027 FR-230).
   *
   * Defaults to the caller's own event, taken from their session — which is
   * what makes another event's branding unaddressable from `/admin/event`. The
   * Super Admin's event detail passes its event explicitly, because a Super
   * Admin administers none and would otherwise have no route to this form.
   *
   * Defaulted HERE rather than relying on the action's own default, so the call
   * this component makes is always explicit about which event it is writing.
   */
  surface?: BrandSurface;
}>) {
  const router = useRouter();
  const [value, setValue] = useState(color ?? "");
  const refusal = useFormErrors({ rendered: RENDERED });
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  // Validated here so the admin is told before submitting, and again by the API,
  // which is the enforcement. The frontend checks it a third time before
  // interpolating it into a stylesheet — three checks guarding three different
  // things, none of them making the others redundant.
  const malformed =
    value.trim() !== "" &&
    !/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value.trim());

  const submit = () => {
    startTransition(async () => {
      refusal.clear();
      setSaved(false);

      const outcome = await saveBrandColor(
        value.trim() === "" ? null : value.trim(),
        surface,
      );
      if (outcome.status === "success") {
        setSaved(true);
        router.refresh();
        return;
      }
      // The fallback is for a refusal that said nothing at all; beside a placed
      // error the split leaves it out.
      refusal.apply({
        ...outcome,
        message:
          outcome.message ?? "The colour was not saved. Please try again.",
      });
    });
  };

  return (
    <Card>
      <CardContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          aria-label="Brand colour"
          className="space-y-4"
        >
          {saved ? (
            <StatusAlert tone="info">
              Saved. Your own workspace picks up the new colour the next time
              you sign in; guest pages show it immediately.
            </StatusAlert>
          ) : null}
          <FormErrorAlert errors={refusal.unplaced} />

          <Field
            label="Primary colour"
            error={
              refusal.placed.brandPrimaryColor ??
              (malformed
                ? "Enter a colour as #RRGGBB or #RRGGBBAA."
                : undefined)
            }
            hint="Leave empty to use the default palette."
          >
            <Input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="#1E88E5"
              autoCapitalize="none"
              spellCheck={false}
              className="font-mono"
            />
          </Field>

          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="size-9 rounded-md border"
              style={{
                // Preview only, and deliberately not the same path as the real
                // stylesheet: this is one element's own background, never a
                // custom property on `body`, so a malformed value can colour
                // nothing but this square.
                backgroundColor:
                  malformed || value.trim() === "" ? undefined : value.trim(),
              }}
            />
            <Button type="submit" disabled={pending || malformed}>
              {pending
                ? "Saving…"
                : value.trim() === ""
                  ? "Use the default palette"
                  : "Save"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
