import type { EventContent } from "@/components/super-admin/event/content-block-form";
import { SocialLinksCard } from "@/components/super-admin/event/social-links-card";
import type { EventWorkspace } from "@/services/event/save-event";

/**
 * The Social media TAB (spec 027 FR-230).
 *
 * Its own tab rather than a fifth card on Terms & content: these are links to
 * places off this site, authored against a platform master list the organiser
 * reads but does not own.
 */
export function EventSocialTab({
  eventId,
  workspace,
  content,
}: {
  eventId: string;
  workspace: EventWorkspace;
  content: EventContent;
}) {
  return (
    <SocialLinksCard
      eventId={eventId}
      workspace={workspace}
      links={content.socialLinks}
      platforms={content.socialPlatforms}
    />
  );
}
