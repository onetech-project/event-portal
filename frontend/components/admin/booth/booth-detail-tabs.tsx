"use client";

import { BoothActivityTable } from "@/components/admin/booth/booth-activity-table";
import { BoothStaffTable } from "@/components/admin/booth/booth-staff-table";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Page } from "@/types/common/paging";
import type { BoothAward, StaffRow } from "@/types/points/admin";

/**
 * Activity and Team & Access — the booth detail page's two tabs (FR-188).
 *
 * A client island ONLY because which tab is open is selected state. Both tables
 * are rendered by the page above and passed through as children of their
 * panels, so the rows themselves never enter the bundle.
 *
 * This is the tenant detail page's shape with booth words, and it inherits that
 * page's two limitations. Both are accepted, and both are written down here so
 * that the next reader knows they were weighed rather than missed:
 *
 *   - ONE set of `q`, `page` and `limit` parameters serves BOTH tabs, because
 *     the search box and the pager write to the ADDRESS (FR-174) and the
 *     address has one namespace. Searching the Activity list therefore re-pages
 *     the roster sitting behind it. Two independent pagers would need two
 *     parameter namespaces in one URL, which costs more than the convenience of
 *     paging one tab while the other holds its place.
 *   - WHICH TAB IS OPEN IS `defaultValue`, not the address. So a link to this
 *     page always arrives on Activity, and a reload after switching to the
 *     roster returns to Activity too: the open tab is neither shareable nor
 *     reload-stable. Putting it in the URL is a change to make when someone
 *     actually needs to send a colleague to the roster — not before, because a
 *     third parameter sharing the namespace above makes the first limitation
 *     worse.
 *
 * There is NO awarded-point total anywhere on this component or the tables it
 * frames (FR-124). Activity lists each award with its own figure, which is what
 * an organiser reads; a sum over them is the thing that was removed.
 */
export function BoothDetailTabs({
  boothID,
  query,
  awards,
  staff,
}: Readonly<{
  /** Needed again below: removing an award addresses the booth it belongs to. */
  boothID: string;
  query: string;
  awards: Page<BoothAward>;
  staff: Page<StaffRow>;
}>) {
  return (
    <Tabs defaultValue="activity" className="flex flex-col gap-4">
      <TabsList variant="line">
        <TabsTrigger value="activity">Activity</TabsTrigger>
        <TabsTrigger value="team">Team &amp; Access</TabsTrigger>
      </TabsList>

      <hr />

      <TabsContent value="activity">
        {/*
          The heading sits INSIDE the table's own header, not here: the design
          puts it on one row with the search box (FR-183), and only the table
          knows whether it drew a search box at all.
        */}
        <Card className="gap-0 space-y-4 bg-background p-5">
          <BoothActivityTable boothID={boothID} query={query} awards={awards} />
        </Card>
      </TabsContent>

      <TabsContent value="team">
        <Card className="gap-0 space-y-4 bg-background p-5">
          {/*
            VIEW ONLY (FR-182, FR-188). Deliberately not `StaffManager`, which
            carried reset-password and deactivate controls — it was deleted on
            2026-09-07 with the last screen that created staff. A roster that
            also administers accounts is two screens sharing one table.
          */}
          <BoothStaffTable staff={staff} />

          {/*
            NO creation link here either, and its absence is the decision.

            `/admin/booths/[id]/users` was DELETED on 2026-09-07 (FR-188). A
            link to a removed route is a 404 an admin finds by clicking, so the
            link went with the page. Staff accounts are administered in one
            place, `/admin/user-management`, once that screen lands; the API
            endpoint behind it is untouched and already serves the acceptance
            suite. Until then there is no UI route to creating a booth operator,
            which is recorded rather than hidden behind a link that lies.
          */}
        </Card>
      </TabsContent>
    </Tabs>
  );
}
