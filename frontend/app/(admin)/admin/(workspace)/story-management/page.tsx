import { StorySubmissionsTable } from "@/components/admin/story/story-submissions-table";
import { PageHeading } from "@/components/ui/feedback";
import { readListPage } from "@/lib/admin/list-page";
import { adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { StorySubmissionRow } from "@/types/points/visitor";

/**
 * Story Management for one event's Admin (spec 029 FR-064–FR-068).
 *
 * A SERVER component: the listing is a read, and a read renders its page. The
 * search and the page live in the ADDRESS rather than in component state, which
 * keeps the read on the server and makes a filtered view shareable — a member
 * of staff investigating a report can send a colleague the exact list.
 *
 * The event is never named here: the API takes it from the session, so another
 * event's submissions are unaddressable rather than merely unlinked.
 */
export default async function StoryManagementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { search, query } = readListPage(await searchParams);

  const submissions = await adminFetch<Page<StorySubmissionRow>>(
    `/admin/story-submissions${search}`,
  );

  return (
    <div className="w-full p-4">
      <PageHeading
        title="Visitor Submissions"
        subtitle="Manage Instagram story proofs and validate visitor points."
      />

      <StorySubmissionsTable
        submissions={submissions}
        query={query}
        workspace="admin"
      />
    </div>
  );
}
