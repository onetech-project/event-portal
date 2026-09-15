import { ScanWorkspace } from "@/components/operator/scan-workspace";

/**
 * Where a booth operator starts every award — and where they scan (FR-149).
 *
 * The scanner used to be `/game-master/scan`, one link away. It is a VIEW of
 * this page now: the press on "SCAN TICKET NOW" opens the camera here, so the
 * browser is asked for the device by the tap rather than by an arriving page.
 * See `ScanWorkspace` for why that distinction decides whether Android works.
 *
 * Still a server component, and still knows nothing about the request. The
 * header above it is what reads the session.
 */
export default function GameMasterHomePage() {
  return (
    <ScanWorkspace
      title="Game Completion Required"
      instruction="Please ensure the visitor has completed the game before entering this data."
      destination="/game-master"
    />
  );
}
