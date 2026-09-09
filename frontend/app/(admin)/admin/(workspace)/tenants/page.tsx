import { TenantList } from "@/components/admin/organisation/tenant-list";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { TenantRow } from "@/types/points/admin";

/**
 * Tenant management (FR-121).
 *
 * A server component: the listing is a READ, and a read renders its page
 * (Principle X). The event is never named here — the API takes it from the
 * session, which is what makes another event's tenants unaddressable.
 */
export default async function TenantsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Paged, searched and filtered by the SERVER (FR-174). The screen used to
  // take an unbounded array, which is fine for six tenants and is not a thing
  // an API should offer.
  const params = await searchParams;
  const { search, query } = readListPage(params);
  // Forwarded as-is: `readListPage` already carries every filter through to the
  // API, so this is only what the CONTROL needs to render its current choice.
  const status = typeof params.status === "string" ? params.status : undefined;
  const tenants = await adminFetch<Page<TenantRow>>(`/admin/tenants${search}`);

  return (
    <div className="w-full p-4">
      <TenantList tenants={tenants} query={query} status={status} />
    </div>
  );
}
