import { NextResponse, type NextRequest } from "next/server";

import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type {
  AvailabilityDecision,
  CheckoutItemInput,
} from "@/types/ticket/selection";

export async function GET(request: NextRequest) {
  const eventId = request.nextUrl.searchParams.get("event_id") ?? "";
  const raw = request.nextUrl.searchParams.get("items") ?? "";

  let items: CheckoutItemInput[];
  try {
    items = JSON.parse(raw) as CheckoutItemInput[];
  } catch {
    items = [];
  }

  if (!eventId || items.length === 0) {
    return NextResponse.json(
      { code: API_CODES.validation, message: "Choose at least one ticket." },
      { status: 400 },
    );
  }

  try {
    const decision = await apiFetch<AvailabilityDecision>(
      "/ticket/availability",
      {
        method: "POST",
        body: { event_id: eventId, items },
        signal: request.signal,
      },
    );
    return NextResponse.json(decision, {
      // Live inventory. A cached answer would offer seats that are gone.
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      return NextResponse.json(
        { code: error.code, message: error.message, data: error.data },
        { status: error.status === 0 ? 502 : error.status },
      );
    }
    return NextResponse.json(
      { code: API_CODES.internal, message: "Something went wrong." },
      { status: 500 },
    );
  }
}
