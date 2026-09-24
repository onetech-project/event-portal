"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Gift } from "lucide-react";
import { toast } from "sonner";
import { BackHeading } from "@/components/operator/back-heading";
import { SuccessModal } from "@/components/shared/success-modal";
import { VisitorCard } from "@/components/operator/visitor-card";
import { Card, CardContent } from "@/components/ui/card";
import { useToastSlot } from "@/hooks/useToastSlot";
import { splitFormErrors } from "@/lib/form-errors";
import { isLeaderboardWindowRefusal } from "@/lib/ticket/scan-refusal";
import { awardPoints } from "@/services/points/award-points";
import type { AwardRecorded, BoothScan } from "@/types/points/booth";

/** The line for a failed award that carries no words of its own. */
const NOT_RECORDED = "The award was not recorded. Try again.";

/**
 * The booth operator's whole interaction: look, press, done.
 *
 * A client island because the press and its answer happen without navigating,
 * and because the answer has three shapes the screen must tell apart — granted,
 * allowance spent, something went wrong. The page around it is a server
 * component that resolved the ticket.
 *
 * There is no amount box, no override, and no file (FR-097). The value shown is
 * the booth's own configuration, and the operator's only choice is whether to
 * press the button — which is what stops a booth deciding what a visitor is
 * worth.
 *
 * ## One button, and both answers arrive over it
 *
 * A GRANT ends in the shared confirmation dialog, which dismisses itself after
 * three seconds and returns to the workspace home — the same ending the till
 * has, because the two workspaces do the same job and an operator moving
 * between them should not have to learn two.
 *
 * A SPENT ALLOWANCE toasts (changed 2026-09-03). The inline `LimitNotice` that
 * used to carry it was removed as off-design, and the button no longer swaps
 * itself out for a "scan the next ticket" one. The consequence is stated rather
 * than discovered: the API's refusal names the booth, the count and the period,
 * and a toast shows all of it for a few seconds instead of holding it on screen
 * until the operator leaves. That is a real loss of legibility for the one
 * refusal an operator most needs to read — accepted, but not accidental. The
 * alternative was worse: with nowhere to render, the press would have done
 * nothing visible at all.
 */
export function AwardPanel({ scan }: Readonly<{ scan: BoothScan }>) {
  const router = useRouter();
  const [granted, setGranted] = useState<AwardRecorded | null>(null);
  // One toast for the panel: a second refusal replaces the first, never stacks.
  const refusalToast = useToastSlot();
  const [pending, startTransition] = useTransition();

  /*
    The API decides, and now it is the ONLY thing that decides.

    A `spent` flag derived from the scan used to pre-empt the press. It is gone
    with the notice it fed: the button is always live, and an operator whose
    visitor has already had this booth's award learns so from the refusal. That
    was always the truthful order — deciding here would be the read-then-write
    the database guard exists to replace, and two operators scanning one
    wristband at the same instant would both have passed it.
  */
  const grant = () => {
    startTransition(async () => {
      refusalToast.dismiss();

      const outcome = await awardPoints(scan.ticket.id);
      if (outcome.status === "success" && outcome.award) {
        setGranted(outcome.award);
        return;
      }
      // Spec 028 FR-275: points closed, or had not opened, since the scan. The
      // award can never be granted, so re-read the page — its scan now refuses
      // too and returns the operator to the scanner with the notice naming the
      // window. No toast here, or the refusal would be said twice.
      if (isLeaderboardWindowRefusal(outcome.code)) {
        router.refresh();
        return;
      }
      /*
        WHY AN AWARD FAILED, IN FULL (FR-016b). This read the message, else a
        fallback, so a refusal carrying only field errors was reported as the
        generic line and its reason dropped. The panel has no inputs: no name is
        rendered, and every sentence the refusal carries is its toast. The
        fixed sentences below stand in only for a refusal with no words at all.

        No `useFormErrors` here, deliberately: its own toast would be the
        second one saying this, under a title that does not say what failed.
      */
      const said = splitFormErrors(outcome, []).unplaced.join(" ");
      // 409010 is the allowance, and its message names the booth and the limit.
      // Anything else is a fault and must not be dressed up as a rule — so the
      // TITLE differs even though both now toast, because "this visitor has had
      // their turn" and "the award did not save" call for different next steps.
      if (outcome.code === 409010) {
        toast.warning("Award not available", {
          id: refusalToast.next(),
          description:
            said || "This visitor has already had this booth's award.",
        });
        return;
      }
      toast.error("Award not recorded", {
        id: refusalToast.next(),
        description: said || NOT_RECORDED,
      });
    });
  };

  return (
    <div className="space-y-4">
      <BackHeading title="Player Point Sector" href="/game-master" />

      <VisitorCard
        name={scan.ticket.visitor_name}
        code={scan.ticket.code}
        email={scan.ticket.visitor_email}
        emailIsPlaceholder={scan.ticket.email_is_placeholder}
      />

      <Card className="border-border bg-card">
        <CardContent className="space-y-4 p-4 text-center">
          <p className="text-[13px] leading-relaxed text-muted-foreground">
            <span className="font-semibold text-foreground">
              {scan.ticket.visitor_name}
            </span>{" "}
            has completed the game! Award Him / Her now to get them closer to
            the Grand Prize.
          </p>

          {/*
            The award is SHOWN and not chosen (FR-097). There is no control here
            to change it, and no parameter on the request that could carry a
            different figure — the booth's configuration decides, so an operator
            cannot decide what a visitor is worth.
          */}
          <p className="inline-flex items-center gap-2 rounded-[10px] border border-highlight/40 bg-highlight/10 px-4 py-2 text-sm font-bold text-highlight">
            <Gift aria-hidden className="size-4" />
            REWARD: +{scan.booth.award} POINTS
          </p>
        </CardContent>
      </Card>

      <Button
        type="button"
        className="w-full p-4.5 h-fit font-bold"
        disabled={pending}
        onClick={grant}
      >
        {pending ? "Awarding…" : "GIVE POINTS & FINISH"}
      </Button>

      <SuccessModal
        open={granted !== null}
        title="Success!"
        description="The points have been credited to the visitor's account."
        /*
          The workspace HOME, and it must arrive there CLOSED (2026-09-11).

          `/game-master/scan` no longer exists — home IS the scanner. What keeps
          the original decision alive is that `ScanWorkspace` reopens the camera
          on NO clean arrival (the `resumeOnArrival` prop that allowed one was
          removed on 2026-09-14): a dialog that closes by itself would otherwise
          drop the operator into a viewfinder they never asked for. Home carries
          "SCAN TICKET NOW", so the next visitor is one tap away and the camera
          opens on an intent — the same reasoning the till follows.

          `replace`, so the back button does not return them to a spent panel
          with a stale confirmation over it.
        */
        onDone={() => router.replace("/game-master")}
      />
    </div>
  );
}
