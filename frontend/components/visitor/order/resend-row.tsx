"use client";

import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { API_CODES } from "@/lib/api-client";
import { useAction } from "@/hooks/useAction";
import { useToastSlot } from "@/hooks/useToastSlot";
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
 *
 * EVERY ANSWER IS A TOAST, and the wait is on the BUTTON (spec 026 FR-016b,
 * amended 2026-09-24). The three answers used to be lines beside the button,
 * each appearing and vanishing as the countdown ran — the row reflowed under
 * the guest's pointer at the press and again when the wait ended. The ticking
 * seconds now live in the disabled button's own label, which is where a guest
 * looks to learn why it is disabled (FR-021j).
 */
export function ResendRow({ orderNumber }: Readonly<{ orderNumber: string }>) {
  // A mutation, so a server action (frontend-architecture-refactor FR-014).
  const resend = useAction(resendGuestTicketEmail);
  // The row's one toast: a second answer replaces the first, never stacks.
  const answer = useToastSlot();

  // Seconds left before another resend will be accepted, held here and nowhere
  // else. Deliberately not persisted and not shared between tabs (FR-021p): the
  // cooldown lives in the server's memory and does not survive a restart, so a
  // deadline the browser remembered could outlast the limit it describes and
  // hold a guest back from a resend the server would have accepted. A fresh load
  // arms the button; the first press resolves the truth either way.
  const [secondsLeft, setSecondsLeft] = useState(0);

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
    const seconds = startCountdown(
      outcome.sent?.retry_after_seconds ?? outcome.retryAfterSeconds ?? 0,
    );

    if (outcome.status === "success") {
      toast.success("Email sent again", {
        id: answer.next(),
        description: "Please check your inbox and spam folder.",
      });
      return;
    }
    // A 429 means "too soon", not "failed" — opposite remedies, so they must
    // not read alike (FR-021q): a wait is INFORMATION, and says when.
    if (outcome.code === API_CODES.rateLimited) {
      toast.info("That email was just sent", {
        id: answer.next(),
        description: `You can ask again in ${seconds}s.`,
      });
      return;
    }
    toast.error("We could not send it just now. Please try again shortly.", {
      id: answer.next(),
    });
  };

  // A server that names no wait gets the floor, not a free button. Zero seconds
  // would leave the control live and turn a held key into a burst of refusals —
  // the exact loop the countdown exists to break, wearing a different hat. The
  // floor is not a guess at the real window: it is short on purpose, so the next
  // press asks the server again rather than stranding a guest behind a number
  // this page invented.
  const startCountdown = (seconds: number): number => {
    const held = seconds > 0 ? seconds : FALLBACK_COOLDOWN_SECONDS;
    setSecondsLeft(held);
    return held;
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
      </div>

      <Button
        onClick={press}
        disabled={resend.isPending || waiting}
        size="lg"
        // `tabular-nums` so the ticking label does not jitter the button width.
        className="bg-brand-surface text-brand tabular-nums hover:bg-brand-line/40"
      >
        <RefreshCw
          aria-hidden
          size={20}
          className={resend.isPending ? "animate-spin" : ""}
        />
        {resend.isPending
          ? "Sending…"
          : waiting
            ? `Resend in ${secondsLeft}s`
            : "Resend email"}
      </Button>
    </div>
  );
}
