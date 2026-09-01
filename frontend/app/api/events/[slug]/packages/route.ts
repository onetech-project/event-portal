import { type NextRequest } from "next/server";

import { apiFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { PackageSummary } from "@/types/ticket/package";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;

  return proxyRead(() =>
    apiFetch<PackageSummary[]>(`/packages/${encodeURIComponent(slug)}`, {
      signal: request.signal,
    }),
  );
}
