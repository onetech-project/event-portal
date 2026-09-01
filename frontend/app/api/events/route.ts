import { type NextRequest } from "next/server";

import { apiFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { EventSummary } from "@/types/event/event";

export async function GET(request: NextRequest) {
  return proxyRead(() =>
    apiFetch<EventSummary[]>("/event", { signal: request.signal }),
  );
}
