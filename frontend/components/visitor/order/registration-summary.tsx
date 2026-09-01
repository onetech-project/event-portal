"use client";

import { Button } from "@/components/ui/button";
import { OrderSummaryPanel } from "@/components/visitor/order/order-summary-panel";
import type { TicketOrderDetail } from "@/types/order/order";
import QrisIcon from "@/components/icons/qris";

/**
 * The registration step's sidebar: the order's money, and the button that
 * leaves for payment.
 *
 * Named for the step rather than for what it shows, because
 * `order-summary-panel.tsx` — which this renders inside — already owns the
 * money. What is added here is the submit affordance and its blocked state.
 */
export function RegistrationSummary({
  order,
  submitting,
  canSubmit,
  onBlockedClick,
}: {
  order: TicketOrderDetail;
  submitting: boolean;
  canSubmit: boolean;
  onBlockedClick: () => void;
}) {
  // No order-hold countdown on this step (Figma 12-4456, clarified
  // 2026-08-05): the shared header's event countdown is the only timer here.
  // The hold still expires server-side.
  return (
    <aside className="lg:sticky lg:top-6">
      <OrderSummaryPanel
        order={order}
        // Form step: the pre-fee subtotal, no fees in any form — neither
        // itemized rows nor a fee-inclusive figure (constitution v4.0.0 fee
        // presentation, spec 011 FR-016).
        phase="registration"
        beforeTotal={
          <div>
            <p className="text-xs font-semibold uppercase text-muted-foreground">
              Payment method
            </p>
            {/* QRIS is the only method, so the radio is pre-selected and
                read-only — but it still LOOKS like the choice it is in the
                design (Figma 12-4456). */}
            <label className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-brand bg-brand-surface px-3 py-2.5 text-sm">
              <span className="flex items-center gap-3">
                {/* Stand-in for the QRIS mark — no logo asset is bundled. */}
                <span
                  aria-hidden
                  className="flex p-1 aspect-square shrink-0 items-center justify-center rounded bg-background text-[9px] font-black tracking-tight"
                >
                  <QrisIcon className="size-8" />
                </span>
                <span>
                  <span className="block font-semibold">QRIS</span>
                  <span className="block text-xs text-muted-foreground">
                    Scan to pay
                  </span>
                </span>
              </span>
              {/* Custom ring-and-dot radio (Figma 206-3145); the sr-only input
                  keeps the real role and checked state for assistive tech. */}
              <span className="relative flex shrink-0 items-center">
                <input
                  type="radio"
                  name="payment_method"
                  checked
                  readOnly
                  aria-label="Pay with QRIS"
                  className="sr-only"
                />
                <span
                  aria-hidden
                  className="flex size-5 items-center justify-center rounded-full border-2 border-brand"
                >
                  <span className="size-2.5 rounded-full bg-brand" />
                </span>
              </span>
            </label>
          </div>
        }
        afterTotal={
          <div
            onClick={canSubmit ? undefined : onBlockedClick}
            data-testid="continue-gate"
          >
            <Button
              size="lg"
              type="submit"
              disabled={!canSubmit || submitting}
              className="w-full bg-brand hover:bg-brand/90 text-brand-foreground transition-all disabled:pointer-events-none"
            >
              {submitting ? "Starting payment…" : "Continue to Payment"}
            </Button>
          </div>
        }
      />
    </aside>
  );
}
