"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import { type PrefixSurface, savePrefix } from "@/services/event/save-prefix";

/**
 * The Prefix tab (spec 027 FR-230, spec 028 FR-037).
 *
 * This closes the gap FR-219 recorded on 2026-09-09 — "the visitor handle
 * prefix has NO console editor, and the seeded value stands" — which was
 * accepted at the time rather than papered over.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE SCREEN MUST SAY THAT OLD HANDLES DO NOT CHANGE.
 *
 * They do not, and cannot: a handle is stamped when the ticket's slot is
 * created, and every list reads that stored value. An organiser who renames
 * mid-event will see two shapes side by side, and without this sentence they
 * will read that as a bug and go looking for a way to "fix" it — which is
 * exactly the backfill the product must not have.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export function PrefixForm({
  surface,
  prefix,
}: {
  surface: PrefixSurface;
  prefix: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(prefix);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await savePrefix(surface, value);
      if (result.status === "success") {
        setSaved(true);
        router.refresh();
        return;
      }
      setError(
        result.fieldErrors?.username_prefix ??
          result.message ??
          "The prefix could not be saved.",
      );
    });
  }

  const example = `${value.trim() || "user"}_04817263`;

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <Field label="Visitor handle prefix" error={error ?? undefined}>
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
            Changing this affects new tickets only.
          </strong>{" "}
          Handles already issued keep the prefix they were created with, so this
          event may show two forms side by side. That is deliberate — a name a
          visitor has already seen should not change under them.
        </p>

        {saved ? <StatusAlert tone="success">Prefix saved.</StatusAlert> : null}

        <Button onClick={submit} disabled={pending || value.trim() === prefix}>
          {pending ? "Saving…" : "Save prefix"}
        </Button>
      </CardContent>
    </Card>
  );
}
