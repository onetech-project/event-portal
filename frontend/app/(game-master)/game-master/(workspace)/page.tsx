import { ScanPrompt } from "@/components/operator/scan-prompt";

/**
 * Where a booth operator starts every award.
 *
 * Static: it renders two sentences and a link, and knows nothing about the
 * request. The header above it is what reads the session.
 */
export default function GameMasterHomePage() {
  return (
    <ScanPrompt
      title="Game Completion Required"
      instruction="Please ensure the visitor has completed the game before entering this data."
      href="/game-master/scan"
    />
  );
}
