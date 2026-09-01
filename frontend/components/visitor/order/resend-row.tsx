"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { API_CODES } from "@/lib/api-client";
import { useAction } from "@/hooks/useAction";
import { resendGuestTicketEmail } from "@/services/order/resend-guest-email";

/**
 * How long to hold the button when the server named no wait at all.
 *
 * Deliberately far shorter than any real window: it is a floor that stops a
 * burst, not an estimate of the cooldown. Whatever the true remaining time is,
 * the next press learns it from the server.
 */
const FALLBACK_COOLDOWN_SECONDS = 5;

/**
 * The recovery path for a confirmation email that never arrived.
 *
 * The address is never shown or asked for — the server sends to the buyer on
 * record, and this button carries only the order number.
 */
export function ResendRow({ orderNumber }: Readonly<{ orderNumber: string }>) {
  // A mutation, so a server action (frontend-architecture-refactor FR-014).
  const resend = useAction(resendGuestTicketEmail);

  // Seconds left before another resend will be accepted, held here and nowhere
  // else. Deliberately not persisted and not shared between tabs (FR-021p): the
  // cooldown lives in the server's memory and does not survive a restart, so a
  // deadline the browser remembered could outlast the limit it describes and
  // hold a guest back from a resend the server would have accepted. A fresh load
  // arms the button; the first press resolves the truth either way.
  const [secondsLeft, setSecondsLeft] = useState(0);

  // A 429 means "too soon", not "failed" — opposite remedies, so they must not
  // read alike (FR-021q).
  const rateLimited = resend.result?.code === API_CODES.rateLimited;
  const failed = resend.result?.status === "error" && !rateLimited;

  // The wait always comes from the server, never from this device's clock or a
  // window compiled into the page (FR-021j). Both answers carry it: the
  // acceptance reports the window it just started, the refusal what is left of
  // the one already running. Seeded from the mutation's own callbacks rather
  // than from an effect watching its result — the countdown is a reaction to an
  // event, not state to be kept in sync with a render.
  const press = async () => {
    const outcome = await resend.run(orderNumber);
    // Null means a second press arrived while the first was in flight.
    if (!outcome) return;
    startCountdown(
      outcome.sent?.retry_after_seconds ?? outcome.retryAfterSeconds ?? 0,
    );
  };

  // A server that names no wait gets the floor, not a free button. Zero seconds
  // would leave the control live and turn a held key into a burst of refusals —
  // the exact loop the countdown exists to break, wearing a different hat. The
  // floor is not a guess at the real window: it is short on purpose, so the next
  // press asks the server again rather than stranding a guest behind a number
  // this page invented.
  const startCountdown = (seconds: number) => {
    setSecondsLeft(seconds > 0 ? seconds : FALLBACK_COOLDOWN_SECONDS);
  };

  // Ticking down re-arms the button on its own (FR-021o). Without this the guest
  // whose email genuinely never arrived is left with a dead control and no way
  // to ask again short of reloading.
  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  const waiting = secondsLeft > 0;

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 pt-4">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-sm text-muted-foreground">
          An email confirmation has been sent to your registered email address.
        </p>

        {/* The acceptance carries the window it just started, so the wait is
            shown here rather than held back until a refusal reveals it
            (FR-021j). Seeding the countdown without displaying it would leave
            the guest with a button that is disabled for no stated reason. */}
        {resend.result?.status === "success" ? (
          <p role="status" className="text-sm font-medium text-emerald-600">
            Email sent again. Please check your inbox and spam folder.
            {waiting ? ` You can ask again in ${secondsLeft}s.` : ""}
          </p>
        ) : null}

        {/* Gated on the countdown, not on the error alone: once the wait is over
            the refusal is history, and leaving it on screen beside a live button
            tells the guest not to press the thing they may now press. */}
        {rateLimited && waiting ? (
          <p
            role="status"
            className="text-sm font-medium text-muted-foreground"
          >
            That email was just sent. You can ask again in {secondsLeft}s.
          </p>
        ) : null}

        {failed ? (
          <p role="status" className="text-sm font-medium text-destructive">
            We could not send it just now. Please try again shortly.
          </p>
        ) : null}
      </div>

      <Button
        onClick={press}
        disabled={resend.isPending || waiting}
        size="lg"
        className="bg-brand-surface text-brand hover:bg-brand-line/40"
      >
        <RefreshCw
          aria-hidden
          size={20}
          className={resend.isPending ? "animate-spin" : ""}
        />
        {resend.isPending ? "Sending…" : "Resend email"}
      </Button>
    </div>
  );
}
