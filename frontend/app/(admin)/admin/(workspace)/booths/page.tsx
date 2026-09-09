import { BoothList } from "@/components/admin/organisation/booth-list";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { BoothRow } from "@/types/points/admin";

/**
 * Booth management (FR-123, FR-124, FR-188).
 *
 * A server component: the listing is a READ, and a read renders its page
 * (Principle X). The event is never named here — the API takes it from the
 * session, which is what makes another event's booths unaddressable.
 *
 * It carries no awarded-point total, no award value and no limit (FR-124). Not
 * withheld from the markup — the API stopped computing a booth total, so there
 * is nothing here to render by accident. A booth's own awards are listed one at
 * a time on its detail page.
 */
export default async function BoothsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Paged, searched and filtered by the SERVER (FR-174). This screen used to
  // hand an unbounded array to a client component and page it separately; the
  // whole envelope now goes to one table that owns its own pager.
  const params = await searchParams;
  const { search, query } = readListPage(params);
  // Forwarded as-is: `readListPage` already carries every filter through to the
  // API, so this is only what the CONTROL needs to render its current choice.
  // It must be undefined and never "" — the select falls back to its all-value
  // sentinel on a nullish value, and an empty string leaves the trigger blank.
  const status = typeof params.status === "string" ? params.status : undefined;
  const booths = await adminFetch<Page<BoothRow>>(`/admin/booths${search}`);

  return (
    <div className="w-full p-4">
      <BoothList booths={booths} query={query} status={status} />
    </div>
  );
}
