import { type NextRequest } from "next/server";

import { apiFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { GenderOption } from "@/types/order/visitor";

export async function GET(request: NextRequest) {
  return proxyRead(() =>
    apiFetch<GenderOption[]>("/ticket/genders", { signal: request.signal }),
  );
}
