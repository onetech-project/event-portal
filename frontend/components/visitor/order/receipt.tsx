import { Ticket } from "lucide-react";

import { ResendRow } from "@/components/visitor/order/resend-row";
import { formatCurrency } from "@/lib/format";
import type { TicketOrderDetail } from "@/types/order/order";

export function Receipt({ order }: Readonly<{ order: TicketOrderDetail }>) {
  return (
    <section
      aria-label="Order receipt"
      className="w-full rounded-2xl border bg-muted/40 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
        <div className="space-y-1">
          <h2 className="text-xs font-semibold tracking-[0.6px] text-muted-foreground uppercase">
            Booking ID
          </h2>
          {/* The real order number, not a prettier short code: it is what the
              guest quotes to support and what their email carries. */}
          <p className="font-mono text-lg font-bold break-all">
            {order.order_id}
          </p>
        </div>

        <div className="space-y-1 text-right">
          <h2 className="text-xs font-semibold tracking-[0.6px] text-muted-foreground uppercase">
            Total paid
          </h2>
          <p className="text-2xl font-extrabold text-brand">
            {formatCurrency(order.total_amount)}
          </p>
        </div>
      </div>

      <ul className="space-y-5 border-b py-5">
        {order.items.map((item, index) => (
          <li key={index} className="flex items-center gap-4">
            <Ticket
              aria-hidden
              size={18}
              className="shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 space-y-1">
              <p className="font-bold wrap-break-word">
                {item.kind === "package"
                  ? item.package_name
                  : item.ticket_type_name}
              </p>
              <p className="text-sm text-muted-foreground">
                Quantity: {item.quantity}{" "}
                {item.quantity === 1 ? "ticket" : "tickets"}
              </p>
            </div>
          </li>
        ))}
      </ul>

      <ResendRow orderNumber={order.order_id} />
    </section>
  );
}
