"use client";

import { ProofDialog } from "@/components/shared/proof-dialog";
import type { ProofLink } from "@/types/points/admin";

/**
 * A sale's receipt, on the screen it was opened from (spec 027 FR-180).
 *
 * THE VIEWER ITSELF MOVED to `components/shared/proof-dialog.tsx` on
 * 2026-09-16, when Story Management needed the same carousel. What stays here
 * is this screen's VOCABULARY — a receipt, attached to a sale — because that is
 * the part FR-180 fixes and the part a reader of the sales table expects to
 * find. The behaviour it used to own, every proof rather than the first and a
 * counter that says how many, is now one component two audiences share.
 */
export function ReceiptDialog({
  proofs,
  onClose,
}: Readonly<{
  /** `null` while closed. Non-empty when an admin has asked for a receipt. */
  proofs: ProofLink[] | null;
  onClose: () => void;
}>) {
  return (
    <ProofDialog
      open={proofs !== null && proofs.length > 0}
      // No captions: every image here is the same kind of thing — a receipt for
      // this one sale — so labelling each would repeat the title per slide.
      slides={(proofs ?? []).map((proof) => ({
        key: proof.id,
        url: proof.url,
      }))}
      title="Receipt"
      description="The proof attached to this sale."
      onClose={onClose}
    />
  );
}
