import { NextResponse, type NextRequest } from "next/server";

import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type { EventTerms } from "@/types/event/event";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  try {
    const terms = await apiFetch<EventTerms>(
      `/ticket/terms-condition/${encodeURIComponent(slug)}`,
      { signal: request.signal },
    );
    return NextResponse.json(terms, {
      // The dialog re-reads precisely because this can change underneath it.
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    if (error instanceof ApiError) {
      // 404002 is not a failure here: an event whose terms are unwritten is a
      // state the dialog words for itself. The code has to survive intact or it
      // becomes indistinguishable from a genuine error.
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
