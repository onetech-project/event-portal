import { ScanWorkspace } from "@/components/operator/scan-workspace";

/**
 * Where a cashier starts every sale — and where they scan (spec 027 FR-149).
 *
 * The scanner used to be `/tenant/scan`, one link away. It is a VIEW of this
 * page now: the press on "SCAN TICKET NOW" opens the camera here, so the
 * browser is asked for the device by the tap rather than by an arriving page.
 * See `ScanWorkspace` for why that distinction decides whether Android works.
 *
 * Still a server component, and still knows nothing about the request. The
 * header above it is what reads the session.
 */
export default function TenantHomePage() {
  return (
    <ScanWorkspace
      title="QRIS Manjo Required"
      instruction={
        <>
          Please ensure the visitor completes their payment transaction using{" "}
          <span className="font-bold">QRIS Manjo</span> before scanning their
          ticket.
        </>
      }
      destination="/tenant"
    />
  );
}
