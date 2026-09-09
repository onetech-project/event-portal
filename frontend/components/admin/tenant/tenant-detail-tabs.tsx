"use client";

import { TenantStaffTable } from "@/components/admin/tenant/tenant-staff-table";
import { TenantSalesTable } from "@/components/admin/tenant/tenant-sales-table";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Page } from "@/types/common/paging";
import type { StaffRow, TenantSale } from "@/types/points/admin";

/**
 * Overview and Team & Access (design nodes 1148-59, 1154-1137).
 *
 * A client island ONLY because a tab is selected state. Both tables are server
 * components rendered above and passed through as children of their panels, so
 * the rows themselves never enter the bundle.
 *
 * The search box and the pager write to the ADDRESS (FR-174), which means a
 * filtered tab is shareable — and it also means both tabs share one set of
 * paging parameters. That is a real limitation and it is deliberate: two
 * independent pagers would need two parameter namespaces in one URL, which is a
 * cost worth more than the convenience of paging one tab while the other holds
 * its place.
 */
export function TenantDetailTabs({
  tenantID,
  query,
  sales,
  staff,
}: Readonly<{
  /** Needed again: voiding a sale addresses the tenant it belongs to. */
  tenantID: string;
  query: string;
  sales: Page<TenantSale>;
  staff: Page<StaffRow>;
}>) {
  return (
    <Tabs defaultValue="overview" className="flex flex-col gap-4">
      <TabsList variant="line">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="team">Team &amp; Access</TabsTrigger>
      </TabsList>

      <hr />

      <TabsContent value="overview">
        {/*
          The heading is INSIDE the table's header now, not here: the design
          puts it on one row with the search box (FR-183).
        */}
        <Card className="gap-0 space-y-4 bg-background p-5">
          <TenantSalesTable tenantID={tenantID} sales={sales} query={query} />
        </Card>
      </TabsContent>

      <TabsContent value="team">
        <Card className="gap-0 space-y-4 bg-background p-5">
          {/*
            VIEW ONLY (FR-182). Deliberately not `StaffManager`, which carries
            reset-password and deactivate controls: every staff account is
            administered in one place, and a roster that also administers
            accounts is two screens sharing one table.
          */}
          <TenantStaffTable staff={staff} />

          {/*
            NO creation link here, and its absence is deliberate (FR-182).

            This tab is a READ-ONLY roster. The standalone users page it used to
            reach was deleted on 2026-09-04; linking to a route that no longer
            exists is a 404 an admin finds by clicking, so the link went with it.
            Cashiers are created at `/admin/user-management` once that exists —
            the API endpoint behind it is untouched and already serves the
            acceptance suite. Until the screen lands there is no UI route to
            creating one, which is recorded rather than hidden.
          */}
        </Card>
      </TabsContent>
    </Tabs>
  );
}
