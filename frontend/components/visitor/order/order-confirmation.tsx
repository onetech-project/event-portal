import { Check } from "lucide-react";
import Link from "next/link";

import { Receipt } from "@/components/visitor/order/receipt";
import { eventDetailPath } from "@/lib/order/order-routes";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { TicketOrderDetail } from "@/types/order/order";

/**
 * The end of the purchase journey: the guest's receipt.
 *
 * Deliberately reads as a record rather than a status page — the order screen
 * they came from was the status page, and by the time they arrive here nothing
 * about the order can change again.
 */
export function OrderConfirmation({
  order,
  event,
}: Readonly<{ order: TicketOrderDetail; event: string }>) {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-10">
      <Card className="items-center gap-6 py-6">
        <CardContent className="flex w-full flex-col items-center gap-6">
          <div className="flex flex-col items-center gap-3 text-center">
            <span
              aria-hidden
              className="flex size-20 items-center justify-center rounded-full bg-emerald-50 dark:bg-emerald-950"
            >
              <Check size={36} strokeWidth={3} className="text-emerald-500" />
            </span>

            <h1 className="text-2xl font-extrabold tracking-tight">
              Payment Successful!
            </h1>

            <p className="text-base text-muted-foreground">
              Thank you for your purchase. Your payment for{" "}
              <span className="font-semibold text-foreground">
                {order.event.name}
              </span>{" "}
              has been successfully processed.
            </p>
          </div>

          <Receipt order={order} />

          {/* The label names where it goes. This button led to the site home
              until the destination moved to the event page; the wording did not
              follow it, leaving a control that read "Back to home" and did not
              go there — the mismatch spec 019 FR-004 forbids on the
              end-of-journey dialog, for the same reason. "Back to the event" is
              what every other link to this destination reads. */}
          <Button
            render={<Link href={eventDetailPath(event)} />}
            variant="outline"
            size="lg"
          >
            Back to the event
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}

// The seconds a refusal reports are extracted by the resend action now, where
// the error envelope is — see `resendGuestTicketEmail`.
