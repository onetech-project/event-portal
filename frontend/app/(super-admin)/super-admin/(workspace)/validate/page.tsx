import { TicketGate } from "@/components/super-admin/ticket/ticket-gate";
import { PageHeading } from "@/components/ui/feedback";

/**
 * A server component (frontend-architecture-refactor FR-023), even though almost everything it frames
 * is interactive.
 *
 * The page renders the heading and the frame; the gate below it owns the camera,
 * the code entry and the check-admit-recheck loop, because none of that survives
 * a navigation. Splitting it this way is the point of the rule rather than an
 * exception to it: what can be server-rendered is, and the island is as small as
 * the interaction requires.
 */
export default function ValidatePage() {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-6 py-8">
      <PageHeading
        title="Validate tickets"
        subtitle="Type the code, or scan the QR on the attendee's ticket."
      />
      <TicketGate />
    </main>
  );
}
