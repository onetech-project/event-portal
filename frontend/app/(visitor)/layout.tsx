import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { Toaster } from "@/components/ui/sonner";

/**
 * Chrome for the event list and ticket validation screens — the two guest
 * destinations the header's nav points at.
 *
 * It also mounts the guest journey's Toaster, since this group is the whole
 * journey: every action's feedback is a toast (spec 026 FR-016b, amended
 * 2026-09-24), and a toast with no Toaster to render it is a refusal nobody
 * sees. LIGHT, whatever the device prefers — the guest pages are designed light
 * and wear no theme switch, so a system-dark toast would be the one dark thing
 * on them.
 *
 * It is mounted BEFORE `children`: Sonner's Toaster subscribes in an effect and
 * replays nothing, and React runs effects child-first, so a toast raised from a
 * child's own mount effect would be published before it is listening and lost.
 * Nothing under this layout toasts on mount today; the order costs nothing and
 * the failure it prevents is silent. (It cost `StaffTheme` its bounce-back
 * notice on a hard load — measured 2026-09-24.)
 */
export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <SiteHeader />
      <Toaster theme="light" position="top-center" richColors closeButton />
      {children}
      <SiteFooter />
    </>
  );
}
