import { type NextRequest } from "next/server";

import { adminFetch } from "@/lib/server/api";
import { proxyRead } from "@/lib/server/read-route";
import type { Page } from "@/types/common/paging";
import type { AttendeeSummary } from "@/types/order/order";

export async function GET(request: NextRequest) {
  // The list parameters travel verbatim, because they are part of the query key
  // (FR-005b): a refetch that dropped them would answer page 1 to a cache entry
  // that means page 2.
  const query = request.nextUrl.searchParams.toString();

  return proxyRead(() =>
    adminFetch<Page<AttendeeSummary>>(
      `/super-admin/attendees${query === "" ? "" : `?${query}`}`,
    ),
  );
}
