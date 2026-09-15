import { LedgerTable } from "@/components/admin/ledger/ledger-table";
import { PageHeading } from "@/components/ui/feedback";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { LedgerPage } from "@/types/points/admin";

/**
 * Visitor History — the point history, read-only (FR-108, FR-218, FR-221).
 *
 * A SERVER component: the listing is a READ, and a read renders its page. The
 * filters live in the ADDRESS rather than in component state, which is what
 * keeps the read on the server and makes a filtered view shareable — an admin
 * settling a dispute can send a colleague the exact list they are looking at.
 *
 * The event is never named: the API takes it from the session, so another
 * event's ledger is unaddressable (FR-109).
 *
 * Nothing here writes. The Adjust dialog this page used to carry was deleted
 * with FR-221; `POST /admin/points/adjust` still answers, with no console
 * surface, deliberately.
 */
export default async function LedgerPageRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;

  /*
    `email` is NOT the search box and has no control on this screen — it never
    had one. It is an EXACT filter that arrives from a LINK when an admin opens
    one visitor, and it is deliberately separate from `query`'s substring match:
    collapsing them would make "ada@" mean two different questions.

    It survived the read-only rebuild on purpose. Removing it alongside the
    Adjust dialog — the only other thing on this page that read it — would
    silently break the one path that opens a single visitor's history, and
    nothing on the page would look any different.
  */
  const email = typeof raw.email === "string" ? raw.email : undefined;
  const { search, query } = readListPage(raw);

  const page = await adminFetch<LedgerPage>(
    `/admin/ledger${search}${email ? `&email=${encodeURIComponent(email)}` : ""}`,
  );

  return (
    <div className="w-full p-4">
      <PageHeading
        title="Visitor History"
        subtitle="Every movement, who made it, and the rule it was made under."
      />

      {/*
        No count line above the table. The pager already says "Showing 1 to 8 of
        50", and two places reporting one total is how they end up disagreeing.
      */}
      <LedgerTable entries={page} query={query} />
    </div>
  );
}
