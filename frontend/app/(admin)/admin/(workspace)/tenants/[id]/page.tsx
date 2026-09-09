import { notFound } from "next/navigation";

import { TenantDetailHeader } from "@/components/admin/tenant/tenant-detail-header";
import { TenantDetailTabs } from "@/components/admin/tenant/tenant-detail-tabs";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { StaffRow, TenantRow, TenantSale } from "@/types/points/admin";

/**
 * One tenant: who earned points there, and who works there (spec 027 FR-180).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE SCREEN PER TENANT, NOT TWO.
 *
 * This replaces `/admin/tenants/[id]/users`, which was a second page for the
 * same subject reached by a different link. Team & Access is now a tab beside
 * Overview, and there is one address to share.
 *
 * NO SUMMARY FIGURE, and that is what still bounds FR-090 and FR-122 now that
 * Principle XI v8.0.0 lets a per-sale amount reach this screen. The design's
 * "Revenue Generated" card remains absent: a row may carry its own figure, and
 * nothing here may sum them.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The tenant is read through the event-scoped endpoint FIRST, so another
 * event's id renders nothing at all — the refusal is the API's, and it is
 * indistinguishable from a tenant that does not exist (FR-030).
 */
export default async function TenantDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { search, query } = readListPage(await searchParams);

  let tenant: TenantRow | null = null;
  try {
    tenant = await adminFetch<TenantRow>(
      `/admin/tenants/${encodeURIComponent(id)}`,
    );
  } catch {
    tenant = null;
  }
  // `notFound()` rather than a redirect to the list: the address was wrong, and
  // the workspace's own 404 says so inside its own chrome (FR-165).
  if (!tenant) notFound();

  // BOTH tabs are fetched, because a tab is not a page: switching must not cost
  // a round trip, and the paging parameters in the address apply to whichever
  // one is open.
  const [sales, staff] = await Promise.all([
    adminFetch<Page<TenantSale>>(
      `/admin/tenants/${encodeURIComponent(id)}/transactions${search}`,
    ),
    adminFetch<Page<StaffRow>>(
      `/admin/users${search}&tenant_id=${encodeURIComponent(id)}`,
    ),
  ]);

  return (
    <div className="w-full space-y-6 p-4">
      <TenantDetailHeader tenant={tenant} />
      <TenantDetailTabs
        tenantID={id}
        query={query}
        sales={sales}
        staff={staff}
      />
    </div>
  );
}
