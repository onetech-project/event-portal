import { ActivitiesCard } from "@/components/super-admin/event/activities-card";
import { GuestStarsCard } from "@/components/super-admin/event/guest-stars-card";
import { GuidelinesCard } from "@/components/super-admin/event/guidelines-card";
import { SocialLinksCard } from "@/components/super-admin/event/social-links-card";
import { TermsEditorCard } from "@/components/super-admin/event/terms-editor-card";
import type { EventWorkspace } from "@/services/event/save-event";

import type {
  ActivityBlock,
  GuestStarBlock,
  GuidelineBlock,
} from "@/types/event/content-block";
import type { EventSocialLink, SocialPlatform } from "@/types/event/event";

export type EventContent = {
  /** Null while unauthored — a state, not a failure (the API answers 404002). */
  terms: string | null;
  activities: ActivityBlock[];
  guestStars: GuestStarBlock[];
  guidelines: GuidelineBlock[];
  /** This event's own channels (spec 024). */
  socialLinks: EventSocialLink[];
  /**
   * The shared platform master, ACTIVE entries only. Filtered where it is
   * read rather than in the card, so the card cannot forget (FR-005).
   */
  socialPlatforms: SocialPlatform[];
};

/**
 * The admin CMS content surface for one event (spec 008 US4): the T&C document
 * and the three content-block collections shown on the guest detail page.
 *
 * Every collection arrives as a prop, fetched by the server component that
 * renders this (frontend-architecture-refactor FR-005a) — there are no reads here any more. What
 * remains is the editing, and each write is a typed server action.
 *
 * Icons come from the fixed documented set; a key outside it earns a 400004 from
 * the server, so the picker only offers valid ones.
 */
/**
 * All five content cards in one column.
 *
 * RETAINED for the single-page layout; the tabbed event detail uses
 * `EventContentTab` and `EventSocialTab` below, which are the same cards split
 * the way FR-230 groups them.
 */
export function EventContentManager({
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
      <ActivitiesCard
        eventId={eventId}
        workspace={workspace}
        blocks={content.activities}
      />
      <GuestStarsCard
        eventId={eventId}
        workspace={workspace}
        blocks={content.guestStars}
      />
      <GuidelinesCard
        eventId={eventId}
        workspace={workspace}
        blocks={content.guidelines}
      />
      <SocialLinksCard
        eventId={eventId}
        workspace={workspace}
        links={content.socialLinks}
        platforms={content.socialPlatforms}
      />
    </div>
  );
}

// --- Terms -------------------------------------------------------------------

// --- Activities --------------------------------------------------------------

// --- Guest stars -------------------------------------------------------------

// --- Guidelines --------------------------------------------------------------
