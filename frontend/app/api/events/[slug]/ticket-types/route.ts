import { type NextRequest } from "next/server";

import { apiFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { TicketTypeSummary } from "@/types/ticket/ticket-type";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  return proxyRead(() =>
    apiFetch<TicketTypeSummary[]>(`/ticket/${encodeURIComponent(slug)}`, {
      signal: request.signal,
    }),
  );
}
