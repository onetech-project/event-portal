import { NextResponse, type NextRequest } from "next/server";

import { ApiError, adminFetch } from "@/lib/server/api";
import type { PaymentOrderHold } from "@/types/payment/payment";

/**
 * What one order holds, against what remains of each ticket type.
 *
 * **Read-only**, for the reason set out in the notifications handler beside
 * this one: a route handler gets no framework origin check, so a mutating one
 * would be the hole the action check closes everywhere else (frontend-architecture-refactor FR-006d).
 *
 * The shortfall this exposes is the whole point — when a notification is lost
 * the order expires and its seats go back on sale, so by the time anyone looks,
 * what the order holds may exceed what is left. Ops needs to see that before
 * asking the gateway to resend.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ orderId: string }> },
) {
  const { orderId } = await params;

  try {
    const holds = await adminFetch<PaymentOrderHold[]>(
      `/super-admin/payment/order/${encodeURIComponent(orderId)}/holds`,
    );
    return NextResponse.json(holds);
  } catch (error) {
    if (error instanceof ApiError) {
      return NextResponse.json(
        { code: error.code, message: error.message },
        { status: error.status === 0 ? 502 : error.status },
      );
    }
    return NextResponse.json(
      { code: 500000, message: "Something went wrong." },
      { status: 500 },
    );
  }
}
