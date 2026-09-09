import { QrScannerScreen } from "@/components/operator/qr-scanner-screen";

/**
 * The booth operator's viewfinder.
 *
 * The camera opens on arrival (FR-146) and there is no way to type a code
 * (FR-147) — the press that used to start the camera now lives on the
 * workspace home, so this screen is only ever reached deliberately.
 */
export default function GameMasterScanPage() {
  return (
    <QrScannerScreen
      title="Scan Visitor QR"
      hint="Scan the visitor's ticket QR code."
      closeHref="/game-master"
      destination="/game-master"
    />
  );
}
