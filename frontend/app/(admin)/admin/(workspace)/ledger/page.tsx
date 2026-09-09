import { AdjustDialog } from "@/components/admin/ledger/adjust-dialog";
import { LedgerTable } from "@/components/admin/ledger/ledger-table";
import { SearchParamInput } from "@/components/super-admin/admin/search-param-input";
import { PageHeading } from "@/components/ui/feedback";
import { ListPagination } from "@/components/super-admin/admin/list-pagination";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { LedgerPage } from "@/types/points/admin";

/**
 * The point history (FR-108).
 *
 * A server component: the listing is a READ, and a read renders its page. The
 * filters live in the ADDRESS rather than in component state, which is what
 * keeps the read on the server and makes a filtered view shareable — an admin
 * settling a dispute can send a colleague the exact list they are looking at.
 *
 * The event is never named: the API takes it from the session, so another
 * event's ledger is unaddressable (FR-109).
 */
export default async function LedgerPageRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const email = typeof raw.email === "string" ? raw.email : undefined;

  // Paging, the free-text search and every filter, read off the address in one
  // place (FR-174). `email` stays an EXACT filter beside `query`'s substring —
  // an admin who opened one visitor means that visitor, not everyone whose
  // address contains those characters.
  const { search, query } = readListPage(raw);

  const page = await adminFetch<LedgerPage>(`/admin/ledger${search}`);

  return (
    <div className="mx-auto w-full max-w-3xl p-4">
      <PageHeading
        title="Point history"
        subtitle="Every movement, who made it, and the rule it was made under."
      />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <SearchParamInput name="query" label="Search" value={query} />
        <SearchParamInput name="email" label="Visitor email" value={email} />
        <AdjustDialog email={email} />
      </div>

      <p className="mb-3 text-sm text-muted-foreground">
        {page.total} movement{page.total === 1 ? "" : "s"}
      </p>

      <LedgerTable entries={page.items} />

      <ListPagination
        page={page.page}
        pageSize={page.limit}
        total={page.total}
        totalPages={page.total_pages}
        className="mt-4"
      />
    </div>
  );
}
