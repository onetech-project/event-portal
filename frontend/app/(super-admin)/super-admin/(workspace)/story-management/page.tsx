import { StorySubmissionsTable } from "@/components/admin/story/story-submissions-table";
import { PageHeading } from "@/components/ui/feedback";
import { buildListQuery, readListParamsFrom } from "@/lib/admin/list-params";
import { adminFetch } from "@/lib/server/api";
import type { Page } from "@/types/common/paging";
import type { StorySubmissionRow } from "@/types/points/visitor";

/**
 * Story Management across every event (spec 029 FR-064, research R16).
 *
 * The Admin's page and this one render the SAME table: they differ by the event
 * filter leading the row and by which console removes a submission, and two
 * copies would drift on exactly those.
 *
 * The event is a FILTER here rather than a boundary — a Super Admin may look at
 * every event at once, which is what makes a pattern of abuse across events
 * visible at all.
 */
export default async function SuperAdminStoryManagementPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const list = readListParamsFrom(await searchParams);
  const eventId = list.filters.event_id;
  const query = list.filters.query ?? "";

  const submissions = await adminFetch<Page<StorySubmissionRow>>(
    `/super-admin/story-submissions?${buildListQuery(list)}`,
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
        workspace="super-admin"
        showEventFilter
        eventId={eventId}
      />
    </div>
  );
}
