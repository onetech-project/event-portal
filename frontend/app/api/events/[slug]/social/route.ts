import { NextResponse, type NextRequest } from "next/server";

import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type { EventDetail, EventSocialLink } from "@/types/event/event";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  try {
    const event = await apiFetch<EventDetail>(
      `/event/${encodeURIComponent(slug)}`,
      { signal: request.signal },
    );
    return NextResponse.json<EventSocialLink[]>(event.social_links ?? [], {
      // The chrome must not outlive an admin's edit to the links.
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
