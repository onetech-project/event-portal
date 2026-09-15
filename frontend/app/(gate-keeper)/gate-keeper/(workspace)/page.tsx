import { ScanWorkspace } from "@/components/operator/scan-workspace";

/**
 * Where a gate keeper spends the whole event (spec 027 FR-149).
 *
 * The precondition here is the visitor's, not the operator's: a ticket is
 * admitted once, so the thing to check before scanning is that this is the
 * person holding it.
 *
 * The scanner used to be `/gate-keeper/scan`, one link away. It is a VIEW of
 * this page now — see `ScanWorkspace`. This is the surface that surfaced the
 * defect: a gate keeper scans all evening, so it is the account most likely to
 * have dismissed a prompt once and lost the camera for good.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * IT ARRIVES WITH THE CAMERA CLOSED, LIKE THE TILL AND THE BOOTH (spec 028
 * FR-146, 2026-09-14).
 *
 * This was the one workspace that reopened an already-granted camera on
 * arrival, because its way home was a PRESS on "SCAN THE NEXT TICKET" — an
 * intent to scan. That button is gone: admitting now ends in the shared success
 * dialog, which closes by itself, and a dialog that closes by itself must not
 * drop anyone into a viewfinder. Doing so here would also read the QR just
 * admitted — often still in frame — straight back as "already used". The cost
 * is one tap per visitor, accepted at clarification. A REFUSED scan still
 * reopens the camera: the operator was mid-scan a moment ago.
 * ─────────────────────────────────────────────────────────────────────────────
 */
export default function GateKeeperHomePage() {
  return (
    <ScanWorkspace
      title="Ticket Required"
      instruction="Scan the visitor's ticket to check it and admit them. A ticket can only be admitted once."
      destination="/gate-keeper"
    />
  );
}
