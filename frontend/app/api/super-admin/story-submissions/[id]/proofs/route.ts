import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { StoryProofLink } from "@/types/points/visitor";

/**
 * The three proofs behind one story submission, for the Super Admin's Story
 * Management (spec 029 FR-066).
 *
 * A ROUTE HANDLER because the dialog that shows them is a client component, and
 * a client component cannot reach the API or read the staff session (Principle
 * X). It is GET-only and fixed to one upstream path per id.
 *
 * A Super Admin may open any event's submission; the API applies no event scope for this route.
 *
 * The links themselves are presigned reads that expire in five minutes, so
 * nothing here may be cached: a stored copy would outlive the credential and
 * then serve a dead address.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return proxyRead(() =>
    adminFetch<{ proofs: StoryProofLink[] }>(
      `/super-admin/story-submissions/${encodeURIComponent(id)}/proofs`,
      { signal: request.signal },
    ),
  );
}
