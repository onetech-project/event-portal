import { ScanPrompt } from "@/components/operator/scan-prompt";

/**
 * Where a cashier starts every sale.
 *
 * Static: it renders two sentences and a link, and knows nothing about the
 * request. The header above it is what reads the session.
 */
export default function TenantHomePage() {
  return (
    <ScanPrompt
      title="QRIS Manjo Required"
      instruction={
        <>
          Please ensure the visitor completes their payment transaction using{" "}
          <span className="font-bold">QRIS Manjo</span> before scanning their
          ticket.
        </>
      }
      href="/tenant/scan"
    />
  );
}
