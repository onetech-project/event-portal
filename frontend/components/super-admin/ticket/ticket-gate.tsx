"use client";

import { useCallback, useState, useTransition } from "react";

import { FormErrorAlert } from "@/components/shared/form-error-alert";
import { TicketScanner } from "@/components/shared/ticket-scanner";
import { ValidationResultCard } from "@/components/super-admin/ticket/validation-result-card";
import { Card, CardContent } from "@/components/ui/card";
import type { ValidationResult } from "@/types/ticket/ticket";
import { applyInvalidations } from "@/lib/client/apply-invalidations";
import { splitFormErrors } from "@/lib/form-errors";
import {
  markTicketUsed,
  validateTicket,
} from "@/services/ticket/validate-ticket";

/*
  The one name the door has an error SLOT for (FR-016b): the scanner's code
  field. Everything else a refusal says — its message, and a field error under
  any other name — is the alert below the scanner. It used to read `code` and
  the message alone, so a refusal filed under another name said nothing.
*/
const RENDERED = ["code"] as const;

/**
 * The door.
 *
 * Irreducibly a client island (frontend-architecture-refactor FR-030): the check-then-admit-then-recheck
 * loop happens without navigating. The page around it is a server component
 * that renders the frame.
 *
 * The camera and the keyboard field are no longer this component's business —
 * `TicketScanner` owns both, and owns the guarantee that they behave
 * identically (spec 027 FR-075). What is left here is what only the door knows:
 * that a code is CHECKED, and that admitting is a second, deliberate act.
 *
 * Both operations are server actions — they mutate a ticket's state, and the
 * credential that authorises them never comes near this code.
 */
export function TicketGate() {
  const [result, setResult] = useState<ValidationResult | null>(null);
  const [messages, setMessages] = useState<readonly string[]>([]);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = useCallback(
    (
      run: () => Promise<Awaited<ReturnType<typeof validateTicket>>>,
    ): Promise<void> =>
      new Promise((resolve) => {
        startTransition(async () => {
          setMessages([]);
          setFieldError(null);

          const outcome = await run();
          // Both calls funnel through here, so the admit path's keys are applied
          // and the lookup path — which names none — costs nothing (FR-005b-i).
          applyInvalidations(outcome);
          if (outcome.result) setResult(outcome.result);
          const { placed, unplaced } = splitFormErrors(outcome, RENDERED);
          setMessages(unplaced);
          setFieldError(placed.code ?? null);

          resolve();
        });
      }),
    [],
  );

  const check = useCallback(
    (raw: string) => {
      void apply(() => validateTicket(raw));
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
        <CardContent>
          <TicketScanner
            onSubmit={check}
            formLabel="Validate ticket"
            submitLabel="Check ticket"
            pendingLabel="Checking…"
            scanLabel="Scan QR code"
            pending={pending}
            error={fieldError}
            autoFocus
          />
        </CardContent>
      </Card>

      {messages.length > 0 ? (
        <div className="mt-4">
          <FormErrorAlert errors={messages} />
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
