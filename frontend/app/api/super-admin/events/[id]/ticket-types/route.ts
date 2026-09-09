import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { TicketTypeAdminView } from "@/types/ticket/ticket-type";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  return proxyRead(() =>
    adminFetch<TicketTypeAdminView[]>(
      `/super-admin/ticket-types?event_id=${encodeURIComponent(id)}`,
    ),
  );
}
