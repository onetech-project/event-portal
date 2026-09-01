"use client";

import { useCallback, useState, useTransition } from "react";

import { QrScanner } from "@/components/admin/ticket/qr-scanner";
import { ValidationResultCard } from "@/components/admin/ticket/validation-result-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { StatusAlert } from "@/components/ui/feedback";
import { Input } from "@/components/ui/input";
import type { ValidationResult } from "@/types/ticket/ticket";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import {
  markTicketUsed,
  validateTicket,
} from "@/services/ticket/validate-ticket";

/**
 * The door.
 *
 * Irreducibly a client island (frontend-architecture-refactor FR-030): it owns a camera, and the
 * check-then-admit-then-recheck loop happens without navigating. The page around
 * it is a server component that renders the frame.
 *
 * Both operations are server actions — they mutate a ticket's state, and the
 * credential that authorises them never comes near this code.
 */
export function TicketGate() {
  const [code, setCode] = useState("");
  const [result, setResult] = useState<ValidationResult | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = useCallback(
    (
      run: () => Promise<Awaited<ReturnType<typeof validateTicket>>>,
    ): Promise<void> =>
      new Promise((resolve) => {
        startTransition(async () => {
          setMessage(null);
          setFieldError(null);

          const outcome = await run();
          // Both calls funnel through here, so the admit path's keys are applied
          // and the lookup path — which names none — costs nothing (FR-005b-i).
          applyInvalidations(outcome);
          if (outcome.result) setResult(outcome.result);
          if (outcome.message) setMessage(outcome.message);
          if (outcome.fieldErrors?.code)
            setFieldError(outcome.fieldErrors.code);

          resolve();
        });
      }),
    [],
  );

  const check = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      setCode(trimmed);
      await apply(() => validateTicket(trimmed));
    },
    [apply],
  );

  // The action re-checks after admitting, so the card describes the ticket's new
  // state rather than a locally assumed one — which is what makes a second
  // attempt visibly refused.
  const admit = useCallback(
    async (ticketCode: string) => {
      await apply(() => markTicketUsed(ticketCode));
    },
    [apply],
  );

  return (
    <>
      <Card>
        <CardContent className="space-y-5">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void check(code);
            }}
            aria-label="Validate ticket"
            className="space-y-4"
          >
            <Field label="Ticket code" error={fieldError ?? undefined}>
              <Input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="ABC234DEFG"
                autoFocus
                autoCapitalize="characters"
                className="font-mono tracking-widest"
              />
            </Field>

            <Button type="submit" disabled={pending || code.trim() === ""}>
              {pending ? "Checking…" : "Check ticket"}
            </Button>
          </form>

          <div className="border-t pt-5">
            <QrScanner onScan={(scanned) => void check(scanned)} />
          </div>
        </CardContent>
      </Card>

      {message ? (
        <div className="mt-4">
          <StatusAlert>{message}</StatusAlert>
        </div>
      ) : null}

      {result ? (
        <div className="mt-4">
          <ValidationResultCard
            result={result}
            onMarkUsed={(ticketCode) => void admit(ticketCode)}
            isMarking={pending}
          />
        </div>
      ) : null}
    </>
  );
}
