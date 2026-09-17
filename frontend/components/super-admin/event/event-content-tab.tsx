import type { EventContent } from "@/components/super-admin/event/content-block-form";
import { TermsEditorCard } from "@/components/super-admin/event/terms-editor-card";
import type { EventWorkspace } from "@/services/event/save-event";

/**
 * The Terms TAB (spec 027 FR-251): the terms and conditions, and nothing else.
 *
 * IT USED TO BE "TERMS & CONTENT" AND CARRY FOUR CARDS. Activities, guest stars
 * and guidelines moved to the Event details tab, because they describe the same
 * thing the event's own fields do — what the event IS. The terms are a
 * different kind of object: a document a guest ACCEPTS, versioned, with its own
 * save model.
 *
 * The wrapper is kept rather than rendering `TermsEditorCard` from the pages
 * directly, so the tab keeps one name and one place to grow if the terms ever
 * gain a sibling.
 */
export function EventContentTab({
  eventId,
  workspace,
  content,
}: {
  eventId: string;
  workspace: EventWorkspace;
  content: EventContent;
}) {
  return (
    <div className="space-y-6">
      <TermsEditorCard
        eventId={eventId}
        workspace={workspace}
        terms={content.terms}
      />
    </div>
  );
}
