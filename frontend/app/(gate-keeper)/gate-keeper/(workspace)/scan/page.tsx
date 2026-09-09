import { QrScannerScreen } from "@/components/operator/qr-scanner-screen";

/**
 * The gate keeper's viewfinder.
 *
 * The camera opens on arrival (FR-146) and there is no way to type a code
 * (FR-147) — the same arrangement the till and the booth use, so an operator
 * working more than one of them is never surprised.
 */
export default function GateKeeperScanPage() {
  return (
    <QrScannerScreen
      title="Scan Visitor QR"
      hint="Scan the visitor's ticket QR code."
      closeHref="/gate-keeper"
      destination="/gate-keeper"
    />
  );
}
