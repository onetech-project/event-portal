"use client";

import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useState, useTransition } from "react";

import { BackHeading } from "@/components/operator/back-heading";
import { AmountField } from "@/components/tenant/transaction/amount-field";
import { ConfirmSaleDialog } from "@/components/tenant/transaction/confirm-dialog";
import { ProofUploader } from "@/components/tenant/transaction/proof-uploader";
import { SuccessModal } from "@/components/shared/success-modal";
import { VisitorCard } from "@/components/operator/visitor-card";
import { Card, CardContent } from "@/components/ui/card";
import { useFormErrors } from "@/hooks/useFormErrors";
import { splitFormErrors } from "@/lib/form-errors";
import { uploadProof } from "@/lib/points/upload-proof";
import { isLeaderboardWindowRefusal } from "@/lib/ticket/scan-refusal";
import { amountIsReady, parseRupiah } from "@/schema/points/transaction";
import { recordSale } from "@/services/points/record-sale";
import type { SaleRecorded, TicketScan } from "@/types/points/tenant";

/** The one field a refusal can be shown beside; see "The amount is the one field". */
const RENDERED = ["amount"] as const;

/**
 * The till, assembled.
 *
 * A client island because a sale is a sequence — attach, price, confirm,
 * confirmed — that happens without navigating, and because the amount must be
 * judged against the floor while it is being typed (FR-079). The page around it
 * is a server component that resolved the ticket; an invalid one never reaches
 * this component at all (FR-078), which is why there is no invalid branch here.
 *
 * ## The amount lives here and nowhere after
 *
 * It is a `useState` in a browser tab, sent once, and gone. Nothing in this
 * module writes it to storage, to a query string, or into the success modal —
 * FR-090 is a property of the whole path, not only of the database, and this is
 * the last place it could leak.
 *
 * ## Both refusals are shown, and they are different refusals
 *
 * The floor is checked here so the operator sees why the button is dead
 * (FR-079), and again by the API, which is the actual enforcement (FR-080). A
 * disagreement between the two is possible and is handled the honest way: the
 * server's message wins the field, because it saw the submission and knows the
 * configuration in force.
 *
 * ## The amount is the one field a refusal can land on
 *
 * `amount` is the only name this form renders an error slot for. A field error
 * under it goes beside the box; EVERYTHING else a refusal carries — its message,
 * and a field error under any other name — is the "Sale not recorded" toast
 * (FR-016b). Before, a refusal's message was filed under the amount whatever it
 * was about, and a field error under any other name was dropped.
 */
export function TransactionForm({ scan }: Readonly<{ scan: TicketScan }>) {
  const router = useRouter();
  const [amount, setAmount] = useState("");
  // The FILE, not a landed upload. Nothing has been sent yet — see below.
  const [proof, setProof] = useState<File | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const refusal = useFormErrors({ rendered: RENDERED });
  const [sale, setSale] = useState<SaleRecorded | null>(null);
  const [pending, startTransition] = useTransition();

  const parsed = parseRupiah(amount);
  const ready =
    // The proof is required (FR-081). A notice saying so used to sit beside
    // the submit button and was removed as off-design — so nothing now explains
    // the dead button to an operator whose amount is already valid. The proof
    // panel's own heading is what has to carry that.
    amountIsReady(amount) && parsed !== null && proof !== null;

  /*
   * Upload FIRST, then record — both inside the one confirmation (changed
   * 2026-09-03).
   *
   * The proof used to be uploaded the moment it was picked. That wrote an
   * `uploads` intent row and an object into the store for every sale an
   * operator started and abandoned, which is the orphan the sweeper exists to
   * clean up, manufactured on purpose.
   *
   * The order is forced and cannot be flipped: the sale cites an upload id, so
   * the object has to exist before the sale is recorded. The residue that
   * remains is the honest one — an upload that lands and a sale that then
   * fails leaves an unclaimed object, which is exactly the case the sweep was
   * built for, and it now happens only when a sale was genuinely attempted.
   */
  const confirm = () => {
    if (!ready || parsed === null || proof === null) return;

    startTransition(async () => {
      refusal.clear();
      setProofError(null);

      const attached = await uploadProof(proof);
      if ("error" in attached) {
        setProofError(attached.error);
        toast.error("Proof not attached", { description: attached.error });
        return;
      }

      const outcome = await recordSale({
        ticketCode: scan.ticket_code,
        amount: parsed,
        proofUploads: [attached.proof.uploadId],
        proofSizeBytes: attached.proof.sizeBytes,
      });

      if (outcome.status === "success" && outcome.sale) {
        setSale(outcome.sale);
        return;
      }
      /*
       * The leaderboard window closed — or had not opened — between the scan
       * and this press (spec 028 FR-275). The sale can never go through, so
       * there is nothing on this form worth keeping: RE-READ the page, whose
       * scan now refuses too and returns the cashier to the scanner with the
       * notice that names the window. Toasting here as well would say it twice.
       */
      if (isLeaderboardWindowRefusal(outcome.code)) {
        router.refresh();
        return;
      }
      // A problem WITH THE AMOUNT stays beside the amount box and nowhere
      // else: it points at a control the operator has to change, and a toast
      // that scrolls away would leave them looking at an unexplained field.
      refusal.apply(outcome);
      const { placed, unplaced } = splitFormErrors(outcome, RENDERED);

      // Everything else is about the SALE, and the operator is looking at the
      // button they just pressed — which is at the bottom of a form long
      // enough to have scrolled the top out of view. The toast says what the
      // form's alert would: the message, and every field error no box shows.
      if (unplaced.length > 0) {
        toast.error("Sale not recorded", { description: unplaced.join(" ") });
      } else if (Object.keys(placed).length === 0) {
        // A refusal carrying no words at all still must not look like nothing
        // happened.
        toast.error("Sale not recorded", {
          description: "The sale was not recorded. Please try again.",
        });
      }
    });
  };

  return (
    <div className="space-y-4">
      <BackHeading title="Complete Transaction" href="/tenant" />

      <VisitorCard
        name={scan.visitor_name}
        code={scan.ticket_code}
        email={scan.email}
        emailIsPlaceholder={scan.email_is_placeholder}
      />

      <Card className="border-border bg-card">
        <CardContent className="space-y-5 p-4">
          <AmountField
            value={amount}
            onChange={(next) => {
              setAmount(next);
              // The server's objection described the previous submission. Keeping
              // it against a figure the operator has since changed reads as a
              // refusal of the new one.
              refusal.clear();
            }}
            error={refusal.placed.amount}
            disabled={pending}
          />
        </CardContent>
      </Card>

      <ProofUploader
        onChange={setProof}
        error={proofError}
        disabled={pending}
      />

      <div className="space-y-4">
        <ConfirmSaleDialog
          amount={parsed ?? "0"}
          visitorName={scan.visitor_name}
          disabled={!ready}
          pending={pending}
          onConfirm={confirm}
        />
      </div>

      <SuccessModal
        open={sale !== null}
        title="Success!"
        // FR-088, quoted rather than paraphrased. One expression so the string
        // in this file is byte-for-byte the string on screen.
        description={
          "The transaction has been saved and the points have been credited to the visitor's account."
        }
        /*
          The workspace HOME, and it must arrive there CLOSED (2026-09-03,
          re-established 2026-09-11).

          This used to land on `/tenant/scan`, which opened a live camera the
          instant the confirmation cleared — so a sale ending three seconds
          after it was recorded put the operator straight into a viewfinder they
          had not asked for.

          `/tenant/scan` no longer exists: home IS the scanner now. What keeps
          this decision alive is that `ScanWorkspace` reopens the camera on NO
          clean arrival, so home renders "SCAN TICKET NOW" and the next customer
          is one tap away with the camera opening on an intent. (The
          `resumeOnArrival` prop that could have undone 2026-09-03 was removed on
          2026-09-14, when the gate stopped using it too.)

          `replace`, so the browser's back button does not land the operator on
          a spent form with a stale confirmation over it.
        */
        onDone={() => router.replace("/tenant")}
      />
    </div>
  );
}
