import { HydrationBoundary, dehydrate } from "@tanstack/react-query";

import { FeeManager } from "@/components/super-admin/payment/fee-manager";
import { PageHeading, StatusAlert } from "@/components/ui/feedback";
import { buildListQuery, readListParamsFrom } from "@/lib/admin/list-params";
import { STALE_LIVE, getQueryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-key";
import { ApiError, adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { FeeAdminView } from "@/types/payment/fee";

/**
 * The GLOBAL fee page (clarified 2026-08-05; scoped by spec 027 FR-228).
 *
 * These rows are applied to every booking on EVERY event, and this is the only
 * surface that edits them. An event's own fees live on its detail page's Fee
 * tab, which shows these alongside them but read-only — for every role,
 * including a Super Admin — because editing one from inside a single event's
 * page would reprice every other event in the product.
 *
 * Editing here never changes existing orders: their fee lines were frozen at
 * booking.
 *
 * A server component (frontend-architecture-refactor FR-023). The read happens here and is dehydrated
 * into the page's query cache (FR-005r); the table and the form below are one
 * client island because picking a row is what decides which fee the form is
 * editing, and that selection belongs to neither half alone.
 *
 * The page being read comes from the address, not from component state (spec 021
 * FR-011), which is what lets this read run on the server at all.
 */
export default async function AdminFeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const list = readListParamsFrom(await searchParams);
  const query = buildListQuery(list);
  const queryClient = getQueryClient();
  const failure = await loadFees(queryClient, query);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">
      <PageHeading
        title="Platform fees"
        subtitle="Applied to every event, on top of anything an event charges of its own. Existing orders keep the fees they were booked with."
      />

      {failure !== null ? (
        <StatusAlert>{failure}</StatusAlert>
      ) : (
        <HydrationBoundary state={dehydrate(queryClient)}>
          <FeeManager query={query} />
        </HydrationBoundary>
      )}
    </main>
  );
}

/**
 * Seeds this page of the list into the request's query cache, or returns the
 * reason there is nothing to show. `fetchQuery`, because this page branches on
 * the outcome (research R14).
 */
async function loadFees(
  queryClient: ReturnType<typeof getQueryClient>,
  query: string,
): Promise<string | null> {
  try {
    await queryClient.fetchQuery({
      queryKey: queryKeys.adminFees(query),
      queryFn: () =>
        adminFetch<Page<FeeAdminView>>(`/super-admin/fees?${query}`),
      staleTime: STALE_LIVE,
    });
    return null;
  } catch (error) {
    return error instanceof ApiError
      ? error.message
      : "Could not load fees. Please try again.";
  }
}
