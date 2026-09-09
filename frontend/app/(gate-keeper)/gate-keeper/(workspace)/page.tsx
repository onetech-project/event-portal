import { ScanPrompt } from "@/components/operator/scan-prompt";

/**
 * Where a gate keeper spends the whole event.
 *
 * The precondition here is the visitor's, not the operator's: a ticket is
 * admitted once, so the thing to check before scanning is that this is the
 * person holding it.
 */
export default function GateKeeperHomePage() {
  return (
    <ScanPrompt
      title="Ticket Required"
      instruction="Scan the visitor's ticket to check it and admit them. A ticket can only be admitted once."
      href="/gate-keeper/scan"
    />
  );
}
