import { NextResponse, type NextRequest } from "next/server";

import { ApiError, adminFetch } from "@/lib/server/api";
import type { PaymentNotification } from "@/types/payment/payment";

/**
 * One order's payment notifications, for the panel that reads them.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * READ-ONLY, AND THAT IS A HARD RULE (frontend-architecture-refactor FR-006d).
 *
 * A route handler receives no framework origin check — that protection belongs
 * to server actions, and it is what pays for the session credential being a
 * cookie the browser attaches automatically. A mutating handler would therefore
 * be precisely the hole the action check closes everywhere else.
 *
 * This one is a `GET` that forwards a `GET`, and it must stay that way.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * It exists because the panel is a dialog opened on demand over a list. A server
 * component cannot fetch for it without a navigation, and the data is live
 * operational state an operator refreshes while reading — one of the few reads
 * that genuinely stays in the browser (FR-005).
 *
 * The credential is not in the browser to send, so the browser calls this and
 * this calls the API.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ orderId: string }> },
) {
  const { orderId } = await params;

  try {
    const notifications = await adminFetch<PaymentNotification[]>(
      `/super-admin/payment/order/${encodeURIComponent(orderId)}/notifications`,
    );
    return NextResponse.json(notifications);
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * Preserves the numeric envelope code the caller branches on.
 *
 * A handler that answered with its own shape would force the client to learn a
 * second error vocabulary for the same API.
 */
function errorResponse(error: unknown) {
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
