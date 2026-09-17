"use client";

import { Ticket } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useEffect, useRef, useState, useTransition } from "react";

import { BackHeading } from "@/components/operator/back-heading";
import { OperatorConfirmDialog } from "@/components/operator/confirm-dialog";
import { SuccessModal } from "@/components/shared/success-modal";
import { VisitorCard } from "@/components/operator/visitor-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { splitFormErrors } from "@/lib/form-errors";
import { admitTicket } from "@/services/gate/admit-ticket";
import type { GateTicket } from "@/types/gate/admission";

/**
 * The refusals a re-read can explain: no such ticket at this gate (404001), used
 * or revoked (409011), outside its admission window (400001 under a 409 — for an
 * admit, which carries no body, that code can only mean the window).
 */
const REFUSAL_CODES = new Set([404001, 409011, 400001]);

/**
 * The gate keeper's ticket screen (spec 027 FR-151; spec 028 FR-151, FR-146).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE READ AND THE WRITE ARE SEPARATE, AND THAT IS THE DESIGN.
 *
 * The page this sits on RESOLVED the ticket; nothing has been admitted yet.
 * Admission happens when the operator presses, and confirms. Folding the two
 * together — a scanner that navigated straight to a write — would mean a
 * refresh, a prefetch or a restored tab admitted a holder nobody scanned.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT ONLY EVER SHOWS A TICKET THAT CAN BE ADMITTED, AND IT ENDS AS A SALE DOES.
 *
 * The page redirects every refused ticket back to the scanner (FR-151), so this
 * panel no longer has "already admitted", "not valid" or "not admissible"
 * states to draw. What is left is the till's ending: a confirmation, then the
 * shared success dialog that leaves by itself after three seconds for the
 * workspace home — where the camera is CLOSED (FR-146). "SCAN THE NEXT TICKET"
 * is gone with the states it followed.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * ## A refusal at the write is re-read, not re-worded (research Decision 30)
 *
 * Between the scan and the press another gate can admit this ticket, or its
 * window can close. The write says so in RFC3339 and cannot tell revoked from
 * used, so the panel does not word it: it re-reads the page, whose read now
 * refuses and returns home with the notice that names the reason legibly.
 *
 * That leaves one case where nobody would say anything: the write refused and
 * the re-read STILL finds the ticket admissible. The page renders this panel
 * again with a fresh `ticket`, and the message held before the refresh is
 * toasted then — so the refusal is shown exactly once, on whichever screen the
 * operator ends up on, and never not at all (FR-152).
 */
export function AdmissionPanel({ ticket }: Readonly<{ ticket: GateTicket }>) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [admitted, setAdmitted] = useState(false);
  /*
   * The fallback, and nothing else. Armed with the ticket object the refused
   * press was made against; a refresh that keeps this panel mounted hands it a
   * NEW object, and only then is the write's message said. A redirect unmounts
   * the panel first, so the home's notice is the only one.
   *
   * A REF, not state: arming it must not render, and spending it inside the
   * effect must not cascade a second render either.
   */
  const unexplained = useRef<{ message: string; ticket: GateTicket } | null>(
    null,
  );
  useEffect(() => {
    const notice = unexplained.current;
    if (!notice || notice.ticket === ticket) return;
    unexplained.current = null;
    toast.error("Not admitted", { description: notice.message });
  }, [ticket]);

  const admit = () => {
    setConfirming(false);
    startTransition(async () => {
      const result = await admitTicket(ticket.ticket_code);

      if (result.status === "success") {
        setAdmitted(true);
        return;
      }

      // Everything the refusal says, message AND field errors: the panel has no
      // input to place one on, and reading the message alone dropped a field
      // map's sentences for the fallback line (FR-016b).
      const message =
        splitFormErrors(result, []).unplaced.join(" ") ||
        "That ticket could not be admitted.";
      if (result.code !== undefined && REFUSAL_CODES.has(result.code)) {
        unexplained.current = { message, ticket };
        router.refresh();
        return;
      }
      // Not a refusal — a fault the re-read cannot explain. Said at the top of
      // the page, where a gate keeper glances rather than reads (FR-152).
      toast.error("Not admitted", { description: message });
    });
  };

  return (
    <div className="space-y-4">
      <BackHeading title="Admit Visitor" href="/gate-keeper" />

      <VisitorCard
        name={ticket.attendee_name}
        code={ticket.ticket_code}
        email={ticket.event_name}
        emailIsPlaceholder={false}
      />

      <Card className="border-border bg-card">
        <CardContent className="flex items-center gap-3 p-4">
          <Ticket aria-hidden className="size-5 shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-foreground">
              {ticket.ticket_type_name}
            </p>
            <p className="truncate text-[13px] text-muted-foreground">
              {ticket.event_name}
            </p>
          </div>
        </CardContent>
      </Card>

      <Button
        type="button"
        className="h-fit w-full p-4.5 font-bold"
        disabled={pending || admitted}
        onClick={() => setConfirming(true)}
      >
        {pending ? "Admitting…" : "ADMIT VISITOR"}
      </Button>

      <OperatorConfirmDialog
        open={confirming}
        title="Admit Visitor?"
        /*
          Provisional copy (FR-151): the gate has no design yet. It names WHO and
          WITH WHAT, because the two mistakes at a gate are the wrong person and
          the wrong day's ticket — and says the admission cannot be undone.
        */
        description={
          <>
            Admit{" "}
            <span className="font-bold text-white">{ticket.attendee_name}</span>{" "}
            with {ticket.ticket_type_name}? A ticket can only be admitted once.
          </>
        }
        onCancel={() => setConfirming(false)}
        onConfirm={admit}
      />

      <SuccessModal
        open={admitted}
        title="Success!"
        description="The visitor has been admitted."
        /*
          The workspace HOME, arriving CLOSED (FR-146, 2026-09-14). The gate used
          to reopen the camera here by itself; a dialog that closes on its own
          must not drop the gate keeper into a viewfinder — where the QR just
          admitted, often still in frame, would read straight back as "already
          used". `replace`, so back does not return to a spent panel.
        */
        onDone={() => router.replace("/gate-keeper")}
      />
    </div>
  );
}
