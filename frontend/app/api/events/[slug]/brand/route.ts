import { NextResponse, type NextRequest } from "next/server";

import { API_CODES, ApiError, apiFetch } from "@/lib/server/api";
import type { EventBrand, EventDetail } from "@/types/event/event";

/**
 * The current event's brand mark, for the guest header (spec 031 FR-008a).
 *
 * WHY THIS EXISTS AT ALL. The header lives in `app/(visitor)/layout.tsx`, which
 * sits above `events/[slug]/` and has no event of its own. Relocating it into
 * the journey layout was specified first and rejected (spec 031, research R10):
 * it would strand four loading/error/not-found boundaries, need a second header
 * host for the listing, double the `role="banner"` landmark, and still show no
 * header at all during a cold shared-link arrival. So the header stays put and
 * resolves its event in the browser — which, under Principle X, means the
 * browser may address THIS application and never the ticketing API.
 *
 * A sibling of `../social/route.ts` in every respect, and for the same reasons.
 * Both read the whole event detail server-side and return one slice of it.
 *
 * The NAME travels with the logo rather than in a second read because FR-007's
 * fallback needs it: an event with no logo shows its name beside the icon mark,
 * so a response carrying only the address would leave the fallback unrenderable.
 *
 * `no-store`, matching the social route: the chrome must not outlive an
 * organiser's upload. The logo OBJECT is cached hard (FR-008b) because its key
 * is unique per upload; the answer about WHICH logo is not.
 */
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
    return NextResponse.json<EventBrand>(
      { name: event.name, logo_url: event.logo_url ?? null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    // Every failure is the caller's cue to render the platform mark, so the
    // status matters only for the browser's own handling — the consumer treats
    // any non-200 exactly as it treats a null logo.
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
