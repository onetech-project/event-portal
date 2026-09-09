"use client";

import { CheckCircle2, CircleSlash, Clock } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useState, useTransition } from "react";

import { BackHeading } from "@/components/operator/back-heading";
import { VisitorCard } from "@/components/operator/visitor-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { StatusAlert } from "@/components/ui/feedback";
import { admitTicket } from "@/services/gate/admit-ticket";
import type { GateTicket } from "@/types/gate/admission";

/**
 * The gate keeper's status screen (FR-151).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * THE READ AND THE WRITE ARE SEPARATE, AND THAT IS THE DESIGN.
 *
 * The page this sits on RESOLVED the ticket; nothing has been admitted yet.
 * Admission happens when the button below is pressed. Folding the two together
 * — a scanner that navigated straight to a write — would mean a refresh, a
 * prefetch or a restored tab admitted a holder nobody scanned.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * `admissible` comes from the server rather than being re-derived here. A
 * screen that decided for itself would eventually disagree with the refusal it
 * gets back — over the admission window most likely, where a ticket for
 * tomorrow is ACTIVE and still not admissible today.
 */
export function AdmissionPanel({ ticket }: Readonly<{ ticket: GateTicket }>) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [admitted, setAdmitted] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const admit = () => {
    startTransition(async () => {
      setRefusal(null);
      const result = await admitTicket(ticket.ticket_code);

      if (result.status === "success") {
        setAdmitted(true);
        return;
      }
      const message = result.message ?? "That ticket could not be admitted.";
      setRefusal(message);
      // Also at the top: the operator's eyes are on the button they just
      // pressed, and a gate is somewhere they glance rather than read.
      toast.error("Not admitted", { description: message });
    });
  };

  const done = admitted || !ticket.admissible;

  return (
    <div className="space-y-4">
      <BackHeading title="Admit Visitor" href="/gate-keeper/scan" />

      <VisitorCard
        name={ticket.attendee_name}
        code={ticket.ticket_code}
        email={ticket.event_name}
        emailIsPlaceholder={false}
      />

      <Card className="border-border bg-card">
        <CardContent className="flex flex-col items-center gap-2 p-5 text-center">
          <StatusMark status={admitted ? "USED" : ticket.status} />
          <p className="text-base font-bold text-foreground">
            {headline(admitted ? "USED" : ticket.status)}
          </p>
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            {detail(ticket, admitted)}
          </p>
        </CardContent>
      </Card>

      {refusal ? <StatusAlert>{refusal}</StatusAlert> : null}

      {done ? (
        <Button
          type="button"
          className="w-full"
          // `replace`, so the back button does not return the gate keeper to a
          // spent panel that still offers its button.
          onClick={() => router.replace("/gate-keeper/scan")}
        >
          SCAN THE NEXT TICKET
        </Button>
      ) : (
        <Button
          type="button"
          className="w-full"
          disabled={pending}
          onClick={admit}
        >
          {pending ? "Admitting…" : "ADMIT VISITOR"}
        </Button>
      )}
    </div>
  );
}

function StatusMark({ status }: Readonly<{ status: string }>) {
  if (status === "USED") {
    return <CheckCircle2 aria-hidden className="size-7 text-highlight" />;
  }
  if (status === "REVOKED") {
    return <CircleSlash aria-hidden className="size-7 text-destructive" />;
  }
  return <Clock aria-hidden className="size-7 text-primary" />;
}

function headline(status: string): string {
  if (status === "USED") return "Already admitted";
  if (status === "REVOKED") return "Not valid";
  return "Ready to admit";
}

/**
 * The sentence beneath the headline.
 *
 * An already-used ticket names WHEN, because that is the fact a gate keeper
 * acts on: a ticket passed back over a fence and one scanned twice by mistake
 * look identical without it.
 */
function detail(ticket: GateTicket, justAdmitted: boolean): string {
  if (justAdmitted) return "Let them through.";
  if (ticket.status === "USED") {
    return ticket.used_at
      ? `This ticket was already used at ${new Date(ticket.used_at).toLocaleString()}.`
      : "This ticket has already been used.";
  }
  if (ticket.status === "REVOKED") {
    return "This ticket has been revoked and cannot be admitted.";
  }
  if (!ticket.admissible) {
    return "This ticket is not admissible right now. Check the date on it.";
  }
  return `${ticket.ticket_type_name} · ${ticket.event_name}`;
}
