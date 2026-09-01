import { NextResponse, type NextRequest } from "next/server";

import { API_CODES, ApiError, apiRequest } from "@/lib/server/api";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ orderNumber: string }> },
) {
  const { orderNumber } = await params;

  let upstream: Response;
  try {
    upstream = await apiRequest(
      `/ticket/order/${encodeURIComponent(orderNumber)}/qris.png`,
      { signal: request.signal },
    );
  } catch (error) {
    const failure =
      error instanceof ApiError
        ? error
        : new ApiError(502, API_CODES.internal, "Could not reach the server.");
    return NextResponse.json(
      { code: failure.code, message: failure.message },
      { status: failure.status === 0 ? 502 : failure.status },
    );
  }

  if (!upstream.ok) {
    // An expired or unstarted payment has no code to draw. Answered as JSON
    // rather than as a broken image, so the panel can say what happened.
    const body = (await upstream.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
    };
    return NextResponse.json(
      {
        code: body.code ?? upstream.status * 1000,
        message: body.message ?? "The payment code is unavailable.",
      },
      { status: upstream.status },
    );
  }

  return new Response(upstream.body, {
    status: 200,
    headers: {
      "Content-Type": upstream.headers.get("Content-Type") ?? "image/png",
      /**
       * `private`, and briefly.
       *
       * Private because the image encodes one guest's payment instruction and a
       * shared cache must never hand it to another. A minute because the code
       * is stable for the life of the payment window but the window itself is
       * not — an expired order must stop serving a scannable code promptly.
       */
      "Cache-Control": "private, max-age=60",
    },
  });
}
