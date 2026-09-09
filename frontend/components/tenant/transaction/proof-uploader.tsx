"use client";

import { useState } from "react";

import { ProofDropZone } from "@/components/operator/proof-drop-zone";
import { useObjectUrl } from "@/hooks/upload/useObjectUrl";

import { proofRejection } from "@/schema/points/transaction";

/**
 * "Select Document" — CHOOSES the payment proof. It does not send it.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * PICKING A FILE TALKS TO NOTHING (changed 2026-09-03).
 *
 * This used to mint an upload credential and push the bytes to the object store
 * the instant a file was chosen. Two things were wrong with that. Every
 * abandoned till session left an `uploads` intent row and an object for a sale
 * that never happened — the exact orphan the sweeper exists to clean up,
 * manufactured on purpose. And an operator who picked the wrong photo had
 * already spent the upload before they could look at it.
 *
 * The upload now happens when the sale is confirmed, in `uploadProof`, which
 * the till calls. This component's whole job is: take a file, refuse it if the
 * API would, and hand it up.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The file is checked HERE, before anything is minted or sent (FR-082). The
 * credential carries the same limits into the store, which is what actually
 * enforces them — this check exists so the operator is told what is wrong while
 * they are still holding the phone.
 */
export function ProofUploader({
  onChange,
  error,
  disabled = false,
}: Readonly<{
  /** Called with the chosen file, or null when there is no usable one. */
  onChange: (file: File | null) => void;
  /**
   * A failure from the SALE's upload attempt. Owned by the till because that is
   * where the upload now happens, but shown here because this is the control
   * the operator has to act on.
   */
  error?: string | null;
  disabled?: boolean;
}>) {
  const [name, setName] = useState<string | null>(null);
  const [rejection, setRejection] = useState<string | null>(null);
  // The accepted file, kept ONLY to render its preview (FR-158). The till holds
  // its own copy for the upload; this one never leaves the component.
  const [preview, setPreview] = useState<File | null>(null);
  const previewUrl = useObjectUrl(preview);

  const choose = (file: File) => {
    setName(file.name);

    // Before anything is minted and before a byte is sent (FR-082).
    const refusal = proofRejection(file);
    if (refusal) {
      setRejection(refusal);
      setPreview(null);
      onChange(null);
      return;
    }
    setRejection(null);
    setPreview(file);
    onChange(file);
  };

  return (
    <ProofDropZone
      fileName={rejection ? null : name}
      attachedName={rejection ? null : name}
      // A refusal of THIS file wins: it is about what the operator just picked,
      // while the sale's error refers to the attempt before it.
      previewUrl={previewUrl}
      error={rejection ?? error ?? null}
      disabled={disabled}
      onFile={choose}
    />
  );
}
