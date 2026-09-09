import { notFound } from "next/navigation";

import { BoothDetailHeader } from "@/components/admin/booth/booth-detail-header";
import { BoothDetailTabs } from "@/components/admin/booth/booth-detail-tabs";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { BoothAward, BoothRow, StaffRow } from "@/types/points/admin";

/**
 * One booth: what it awarded, and who works there (spec 027 FR-124, FR-188).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE SCREEN PER BOOTH, NOT TWO.
 *
 * This is the tenant detail page's shape with booth words, and the resemblance
 * is the requirement rather than a copy that happened. `/admin/booths/[id]/users`
 * was DELETED in the same change: it was a second page for the same subject
 * reached by a different link, and Team & Access is a tab here now. There is one
 * address to share.
 *
 * NO AWARDED-POINT TOTAL, anywhere on this page or below it (FR-124). The API
 * stopped computing one, so `BoothRow` carries no `points` field and there is
 * nothing here to sum by accident. The Activity tab lists each award with its
 * own figure, which is what an organiser actually reads; the header says only
 * WHETHER this booth overrides the event's points, never by how much.
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The booth is read through the event-scoped endpoint FIRST, so another event's
 * id renders nothing at all — the refusal is the API's, and it is
 * indistinguishable from a booth that does not exist (FR-030).
 */
export default async function BoothDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { search, query } = readListPage(await searchParams);

  let booth: BoothRow | null = null;
  try {
    booth = await adminFetch<BoothRow>(
      `/admin/booths/${encodeURIComponent(id)}`,
    );
  } catch {
    booth = null;
  }
  /*
    `notFound()` rather than a redirect to the list: the address was wrong, and
    the workspace's own 404 says so inside its own chrome (FR-165). The deleted
    booth users page redirected instead, which is why a mistyped id used to land
    an admin on a full list of booths with no indication that anything had gone
    wrong — a redirect answers a question nobody asked.
  */
  if (!booth) notFound();

  // BOTH tabs are fetched, because a tab is not a page: switching must not cost
  // a round trip, and the paging parameters in the address apply to whichever
  // one is open.
  const [awards, staff] = await Promise.all([
    adminFetch<Page<BoothAward>>(
      `/admin/booths/${encodeURIComponent(id)}/awards${search}`,
    ),
    // `&`, not `?` — `readListPage` always returns a search string with its own
    // leading `?`, so the booth filter joins the parameters already there.
    adminFetch<Page<StaffRow>>(
      `/admin/users${search}&booth_id=${encodeURIComponent(id)}`,
    ),
  ]);

  return (
    <div className="w-full space-y-6 p-4">
      <BoothDetailHeader booth={booth} />
      <BoothDetailTabs
        boothID={id}
        query={query}
        awards={awards}
        staff={staff}
      />
    </div>
  );
}
