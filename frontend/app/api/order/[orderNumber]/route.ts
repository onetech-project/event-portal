import { NextResponse, type NextRequest } from "next/server";

import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type { TicketOrderDetail } from "@/types/order/order";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orderNumber: string }> },
) {
  const { orderNumber } = await params;

  try {
    // No credential: an order number is the guest's own bearer token for their
    // order, which is how the API treats it too.
    const order = await apiFetch<TicketOrderDetail>(
      `/ticket/order/${encodeURIComponent(orderNumber)}`,
      { signal: request.signal },
    );
    return NextResponse.json(order, {
      // Live payment state. A cached copy would tell a guest their paid order is
      // still awaiting payment.
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return NextResponse.json(
        { code: error.code, message: error.message },
        { status: error.status === 0 ? 502 : error.status },
      );
    }
    return NextResponse.json(
      { code: API_CODES.internal, message: "Something went wrong." },
      { status: 500 },
    );
  }
}
